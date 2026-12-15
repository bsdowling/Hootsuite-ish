import { readFileSync } from "node:fs";
import type { LinkedInAppConfig } from "../../config.js";

const LINKEDIN_AUTH_URL = "https://www.linkedin.com/oauth/v2/authorization";
const LINKEDIN_TOKEN_URL = "https://www.linkedin.com/oauth/v2/accessToken";
const LINKEDIN_USERINFO_URL = "https://api.linkedin.com/v2/userinfo";
const LINKEDIN_UGC_URL = "https://api.linkedin.com/v2/ugcPosts";
const LINKEDIN_ASSETS_URL = "https://api.linkedin.com/v2/assets?action=registerUpload";

/** Scopes for Sign In with LinkedIn (OpenID) + Share on LinkedIn. */
export const LINKEDIN_SCOPES = [
  "openid",
  "profile",
  "email",
  "w_member_social",
] as const;

export type LinkedInTokenResponse = {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
  scope?: string;
  id_token?: string;
};

export type LinkedInUserInfo = {
  sub: string;
  name?: string;
  given_name?: string;
  family_name?: string;
  email?: string;
  picture?: string;
};

async function readErrorBody(res: Response): Promise<string> {
  try {
    const text = await res.text();
    return text.slice(0, 2000);
  } catch {
    return "(unreadable body)";
  }
}

export function buildLinkedInAuthorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    state: input.state,
    scope: LINKEDIN_SCOPES.join(" "),
  });
  return `${LINKEDIN_AUTH_URL}?${params.toString()}`;
}

export async function exchangeLinkedInCode(input: {
  config: LinkedInAppConfig;
  code: string;
}): Promise<LinkedInTokenResponse> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.config.redirectUri,
    client_id: input.config.clientId,
    client_secret: input.config.clientSecret,
  });

  const res = await fetch(LINKEDIN_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) {
    throw new Error(
      `LinkedIn token exchange failed (${res.status}): ${await readErrorBody(res)}`,
    );
  }
  return (await res.json()) as LinkedInTokenResponse;
}

export async function fetchLinkedInUserInfo(
  accessToken: string,
): Promise<LinkedInUserInfo> {
  const res = await fetch(LINKEDIN_USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(
      `LinkedIn userinfo failed (${res.status}): ${await readErrorBody(res)}`,
    );
  }
  return (await res.json()) as LinkedInUserInfo;
}

function personUrn(accountId: string): string {
  if (accountId.startsWith("urn:li:person:")) {
    return accountId;
  }
  return `urn:li:person:${accountId}`;
}

export async function createLinkedInTextPost(input: {
  accessToken: string;
  accountId: string;
  commentary: string;
}): Promise<{ id: string }> {
  const payload = {
    author: personUrn(input.accountId),
    lifecycleState: "PUBLISHED",
    specificContent: {
      "com.linkedin.ugc.ShareContent": {
        shareCommentary: { text: input.commentary },
        shareMediaCategory: "NONE",
      },
    },
    visibility: {
      "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC",
    },
  };

  const res = await fetch(LINKEDIN_UGC_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      "Content-Type": "application/json",
      "X-Restli-Protocol-Version": "2.0.0",
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(
      `LinkedIn text post failed (${res.status}): ${await readErrorBody(res)}`,
    );
  }
  const id =
    res.headers.get("x-restli-id") ??
    res.headers.get("X-RestLi-Id") ??
    `unknown-${Date.now()}`;
  return { id };
}

type RegisterUploadResponse = {
  value: {
    asset: string;
    uploadMechanism: {
      "com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest": {
        uploadUrl: string;
        headers?: Record<string, string>;
      };
    };
  };
};

export async function createLinkedInImagePost(input: {
  accessToken: string;
  accountId: string;
  commentary: string;
  filePath: string;
  mimeType: string;
}): Promise<{ id: string; asset: string }> {
  const owner = personUrn(input.accountId);
  const registerRes = await fetch(LINKEDIN_ASSETS_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      "Content-Type": "application/json",
      "X-Restli-Protocol-Version": "2.0.0",
    },
    body: JSON.stringify({
      registerUploadRequest: {
        recipes: ["urn:li:digitalmediaRecipe:feedshare-image"],
        owner,
        serviceRelationships: [
          {
            relationshipType: "OWNER",
            identifier: "urn:li:userGeneratedContent",
          },
        ],
      },
    }),
  });
  if (!registerRes.ok) {
    throw new Error(
      `LinkedIn image register failed (${registerRes.status}): ${await readErrorBody(registerRes)}`,
    );
  }
  const registered = (await registerRes.json()) as RegisterUploadResponse;
  const uploadUrl =
    registered.value.uploadMechanism[
      "com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest"
    ].uploadUrl;
  const uploadHeaders =
    registered.value.uploadMechanism[
      "com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest"
    ].headers ?? {};
  const asset = registered.value.asset;
  const bytes = readFileSync(input.filePath);

  const uploadRes = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      ...uploadHeaders,
      Authorization: `Bearer ${input.accessToken}`,
      "Content-Type": input.mimeType || "application/octet-stream",
    },
    body: bytes,
  });
  if (!uploadRes.ok) {
    throw new Error(
      `LinkedIn image upload failed (${uploadRes.status}): ${await readErrorBody(uploadRes)}`,
    );
  }

  const payload = {
    author: owner,
    lifecycleState: "PUBLISHED",
    specificContent: {
      "com.linkedin.ugc.ShareContent": {
        shareCommentary: { text: input.commentary },
        shareMediaCategory: "IMAGE",
        media: [
          {
            status: "READY",
            description: { text: input.commentary.slice(0, 200) || "Image" },
            media: asset,
            title: { text: "Image" },
          },
        ],
      },
    },
    visibility: {
      "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC",
    },
  };

  const postRes = await fetch(LINKEDIN_UGC_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      "Content-Type": "application/json",
      "X-Restli-Protocol-Version": "2.0.0",
    },
    body: JSON.stringify(payload),
  });
  if (!postRes.ok) {
    throw new Error(
      `LinkedIn image post failed (${postRes.status}): ${await readErrorBody(postRes)}`,
    );
  }
  const id =
    postRes.headers.get("x-restli-id") ??
    postRes.headers.get("X-RestLi-Id") ??
    `unknown-${Date.now()}`;
  return { id, asset };
}
