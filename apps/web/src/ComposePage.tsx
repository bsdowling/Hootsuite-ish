import {
  evaluatePlatformConstraints,
  platformConstraints,
  resolveMediaKind,
  type PlatformConstraint,
  type PlatformId,
} from "@hootsuite-ish/core/platformConstraints";
import type { PublishRequest } from "@hootsuite-ish/core/publish";
import { useEffect, useId, useMemo, useState } from "react";
import {
  defaultScheduleLocalValue,
  fetchAccounts,
  fetchPlatforms,
  localInputToIsoUtc,
  publishNow,
  schedulePublish,
  startOAuth,
  type AccountRow,
} from "./api";

type ImageAttachment = {
  file: File;
  previewUrl: string;
};

type ActionState =
  | { status: "idle" }
  | { status: "working"; label: string }
  | { status: "ok"; message: string }
  | { status: "error"; message: string };

function platformLabel(platform: string): string {
  if (platform in platformConstraints) {
    return platformConstraints[platform as PlatformId].label;
  }
  return platform;
}

export function ComposePage() {
  const captionId = useId();
  const imageId = useId();

  const [platforms, setPlatforms] = useState<PlatformConstraint[]>([]);
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [caption, setCaption] = useState("");
  const [image, setImage] = useState<ImageAttachment | null>(null);
  const [selectedAccountIds, setSelectedAccountIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [action, setAction] = useState<ActionState>({ status: "idle" });
  const [scheduleLocal, setScheduleLocal] = useState(defaultScheduleLocalValue);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setLoadError(null);
      try {
        const [platformRows, accountRows] = await Promise.all([
          fetchPlatforms(),
          fetchAccounts(),
        ]);
        if (cancelled) return;
        setPlatforms(platformRows);
        setAccounts(accountRows);
        const linkedIn = accountRows.filter(
          (row) => row.platform === "linkedin" && row.status === "active",
        );
        if (linkedIn.length > 0) {
          setSelectedAccountIds(new Set(linkedIn.map((row) => row.id)));
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : "Failed to load compose data");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (image) URL.revokeObjectURL(image.previewUrl);
    };
  }, [image]);

  const mediaSummary = useMemo(() => {
    const imageCount = image ? 1 : 0;
    return {
      kind: resolveMediaKind(imageCount, false),
      imageCount,
      fileSizeMb: image ? image.file.size / (1024 * 1024) : undefined,
    };
  }, [image]);

  const selectedAccounts = useMemo(
    () => accounts.filter((row) => selectedAccountIds.has(row.id)),
    [accounts, selectedAccountIds],
  );

  const previewPlatforms = useMemo(() => {
    const fromSelection = new Set(
      selectedAccounts.map((row) => row.platform as PlatformId),
    );
    // Always show LinkedIn + any selected platforms; include stubs for day-one list.
    const ids = new Set<PlatformId>(["linkedin"]);
    for (const id of fromSelection) ids.add(id);
    for (const platform of platforms) {
      if (!platform.enabled) ids.add(platform.id);
    }
    return platforms.filter((platform) => ids.has(platform.id));
  }, [platforms, selectedAccounts]);

  const evaluations = useMemo(
    () =>
      previewPlatforms.map((platform) =>
        evaluatePlatformConstraints(platform, caption, mediaSummary),
      ),
    [previewPlatforms, caption, mediaSummary],
  );

  function toggleAccount(id: string) {
    setSelectedAccountIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function onImageChange(fileList: FileList | null) {
    const file = fileList?.[0];
    setImage((prev) => {
      if (prev) URL.revokeObjectURL(prev.previewUrl);
      if (!file) return null;
      return { file, previewUrl: URL.createObjectURL(file) };
    });
  }

  function clearImage() {
    setImage((prev) => {
      if (prev) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
  }

  async function onConnectLinkedIn() {
    setAction({ status: "working", label: "Starting LinkedIn connect…" });
    try {
      const result = await startOAuth("linkedin");
      if (result.ok) {
        window.open(result.authorizeUrl, "_blank", "noopener,noreferrer");
        setAction({
          status: "ok",
          message: "Opened LinkedIn authorize URL in a new tab.",
        });
        return;
      }
      setAction({
        status: "error",
        message: result.message,
      });
    } catch (err) {
      setAction({
        status: "error",
        message: err instanceof Error ? err.message : "Connect failed",
      });
    }
  }

  async function onConnectTikTok() {
    setAction({ status: "working", label: "Starting TikTok OAuth…" });
    try {
      const result = await startOAuth("tiktok");
      if (result.ok) {
        window.location.href = result.authorizeUrl;
        return;
      }
      setAction({
        status: "error",
        message: result.message,
      });
    } catch (err) {
      setAction({
        status: "error",
        message: err instanceof Error ? err.message : "Connect failed",
      });
    }
  }

  async function onConnectFacebook() {
    setAction({ status: "working", label: "Starting Facebook Login…" });
    try {
      const result = await startOAuth("facebook");
      if (result.ok) {
        window.location.href = result.authorizeUrl;
        return;
      }
      setAction({
        status: "error",
        message: result.message,
      });
    } catch (err) {
      setAction({
        status: "error",
        message: err instanceof Error ? err.message : "Connect failed",
      });
    }
  }

  async function onConnectPlatform(platform: "x" | "youtube", label: string) {
    setAction({ status: "working", label: `Starting ${label} OAuth…` });
    try {
      const result = await startOAuth(platform);
      if (result.ok) {
        window.location.href = result.authorizeUrl;
        return;
      }
      setAction({
        status: "error",
        message: result.message,
      });
    } catch (err) {
      setAction({
        status: "error",
        message: err instanceof Error ? err.message : "Connect failed",
      });
    }
  }

  async function onPublish() {
    if (selectedAccountIds.size === 0) {
      setAction({
        status: "error",
        message: "Select at least one connected destination.",
      });
      return;
    }

    const payload: PublishRequest = {
      caption,
      accountIds: [...selectedAccountIds],
      media: image
        ? {
            kind: "image",
            fileName: image.file.name,
            mimeType: image.file.type || "application/octet-stream",
            sizeBytes: image.file.size,
          }
        : undefined,
    };

    setAction({ status: "working", label: "Publishing…" });
    try {
      const { body } = await publishNow(payload, image?.file ?? null);
      if (body.ok) {
        setAction({
          status: "ok",
          message: `Published (${body.jobIds.length} job${body.jobIds.length === 1 ? "" : "s"}).`,
        });
        return;
      }
      setAction({
        status: "error",
        message: body.message,
      });
    } catch (err) {
      setAction({
        status: "error",
        message: err instanceof Error ? err.message : "Publish failed",
      });
    }
  }

  async function onSchedule() {
    if (selectedAccountIds.size === 0) {
      setAction({
        status: "error",
        message: "Select at least one connected destination.",
      });
      return;
    }

    let scheduledAt: string;
    try {
      scheduledAt = localInputToIsoUtc(scheduleLocal);
    } catch (err) {
      setAction({
        status: "error",
        message: err instanceof Error ? err.message : "Invalid schedule time",
      });
      return;
    }

    const payload: PublishRequest = {
      caption,
      accountIds: [...selectedAccountIds],
      media: image
        ? {
            kind: "image",
            fileName: image.file.name,
            mimeType: image.file.type || "application/octet-stream",
            sizeBytes: image.file.size,
          }
        : undefined,
    };

    setAction({ status: "working", label: "Scheduling…" });
    try {
      const { body } = await schedulePublish(
        { ...payload, scheduledAt },
        image?.file ?? null,
      );
      if (body.ok) {
        setAction({
          status: "ok",
          message: `Scheduled for ${new Date(body.scheduledAt).toLocaleString()}. Keep this app running and the machine awake.`,
        });
        setScheduleLocal(defaultScheduleLocalValue());
        return;
      }
      setAction({
        status: "error",
        message: body.message,
      });
    } catch (err) {
      setAction({
        status: "error",
        message: err instanceof Error ? err.message : "Schedule failed",
      });
    }
  }

  const linkedInAccounts = accounts.filter((row) => row.platform === "linkedin");
  const facebookAccounts = accounts.filter((row) => row.platform === "facebook");
  const instagramAccounts = accounts.filter((row) => row.platform === "instagram");
  const tikTokAccounts = accounts.filter((row) => row.platform === "tiktok");
  const xAccounts = accounts.filter((row) => row.platform === "x");
  const youTubeAccounts = accounts.filter((row) => row.platform === "youtube");
  const otherAccounts = accounts.filter(
    (row) =>
      !["linkedin", "facebook", "instagram", "tiktok", "x", "youtube"].includes(
        row.platform,
      ),
  );
  const stubPlatforms = platforms.filter(
    (platform) => !platform.enabled && platform.id !== "tiktok",
  );

  return (
    <div className="compose">
      <section className="panel">
        <h2>Compose</h2>
        <p className="panel-lede">
          One caption and optional image, then pick destinations. Enable Facebook Page, Instagram,
          and personal Facebook destinations on Setup with Add Facebook account. Instagram requires
          an image.
        </p>

        {loading && <p>Loading accounts and platform limits…</p>}
        {loadError && <p className="error">{loadError}</p>}

        {!loading && !loadError && (
          <>
            <div className="field">
              <label htmlFor={captionId}>Caption</label>
              <textarea
                id={captionId}
                value={caption}
                onChange={(event) => setCaption(event.target.value)}
                rows={6}
                placeholder="What are you posting?"
              />
              <p className="field-hint">{caption.length} characters</p>
            </div>

            <div className="field">
              <label htmlFor={imageId}>Image</label>
              <div className="image-row">
                <input
                  id={imageId}
                  type="file"
                  accept="image/*"
                  onChange={(event) => onImageChange(event.target.files)}
                />
                {image && (
                  <button type="button" className="btn ghost" onClick={clearImage}>
                    Remove
                  </button>
                )}
              </div>
              {image && (
                <figure className="image-preview">
                  <img src={image.previewUrl} alt="Attached preview" />
                  <figcaption>
                    {image.file.name} · {(image.file.size / 1024).toFixed(0)} KB
                  </figcaption>
                </figure>
              )}
              <p className="field-hint">
                Video and carousel packing land with the media pipeline. Milestone 1 publish path is
                text or a single image.
              </p>
            </div>
          </>
        )}
      </section>

      <section className="panel">
        <h2>Destinations</h2>

        <div className="destination-block">
          <h3>LinkedIn</h3>
          {linkedInAccounts.length === 0 ? (
            <div className="empty-dest">
              <p>No LinkedIn account connected yet.</p>
              <button
                type="button"
                className="btn"
                onClick={() => void onConnectLinkedIn()}
                disabled={action.status === "working"}
              >
                Connect LinkedIn
              </button>
              <p className="field-hint">
                Configure LinkedIn credentials under Setup, or set{" "}
                <code>HOOTSUITE_ISH_LINKEDIN_MOCK=1</code> for offline testing.
              </p>
            </div>
          ) : (
            <ul className="account-list">
              {linkedInAccounts.map((account) => (
                <li key={account.id}>
                  <label className="account-option">
                    <input
                      type="checkbox"
                      checked={selectedAccountIds.has(account.id)}
                      onChange={() => toggleAccount(account.id)}
                    />
                    <span>
                      <strong>{account.displayName}</strong>
                      <span className="muted"> · {account.accountId}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="destination-block">
          <h3>Facebook</h3>
          {facebookAccounts.length === 0 ? (
            <div className="empty-dest">
              <p>No Facebook Page or personal destinations enabled yet.</p>
              <button
                type="button"
                className="btn"
                onClick={() => void onConnectFacebook()}
                disabled={action.status === "working"}
              >
                Add Facebook account
              </button>
              <p className="field-hint">
                Connect with Facebook Login, then enable Page and personal destinations on Setup. Use{" "}
                <code>HOOTSUITE_ISH_META_MOCK=1</code> offline.
              </p>
            </div>
          ) : (
            <ul className="account-list">
              {facebookAccounts.map((account) => (
                <li key={account.id}>
                  <label className="account-option">
                    <input
                      type="checkbox"
                      checked={selectedAccountIds.has(account.id)}
                      onChange={() => toggleAccount(account.id)}
                    />
                    <span>
                      <strong>{account.displayName}</strong>
                      <span className="muted"> · {account.accountId}</span>
                      {account.destinationKind ? (
                        <span className="muted"> · {account.destinationKind}</span>
                      ) : null}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="destination-block">
          <h3>Instagram</h3>
          {instagramAccounts.length === 0 ? (
            <div className="empty-dest">
              <p>No Instagram Professional destinations enabled yet.</p>
              <p className="field-hint">
                Instagram uses Facebook Login. Add a Facebook account, then enable linked
                Professional IG destinations on Setup. Personal Instagram cannot be published via the
                API.
              </p>
            </div>
          ) : (
            <ul className="account-list">
              {instagramAccounts.map((account) => (
                <li key={account.id}>
                  <label className="account-option">
                    <input
                      type="checkbox"
                      checked={selectedAccountIds.has(account.id)}
                      onChange={() => toggleAccount(account.id)}
                    />
                    <span>
                      <strong>{account.displayName}</strong>
                      <span className="muted"> · {account.accountId}</span>
                      {account.destinationKind ? (
                        <span className="muted"> · {account.destinationKind}</span>
                      ) : null}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="destination-block">
          <h3>TikTok</h3>
          {tikTokAccounts.length === 0 ? (
            <div className="empty-dest">
              <p>No TikTok creator connected yet.</p>
              <button
                type="button"
                className="btn"
                onClick={() => void onConnectTikTok()}
                disabled={action.status === "working"}
              >
                Connect TikTok
              </button>
              <p className="field-hint">
                Video-first Content Posting. Use <code>HOOTSUITE_ISH_TIKTOK_MOCK=1</code> offline.
              </p>
            </div>
          ) : (
            <ul className="account-list">
              {tikTokAccounts.map((account) => (
                <li key={account.id}>
                  <label className="account-option">
                    <input
                      type="checkbox"
                      checked={selectedAccountIds.has(account.id)}
                      onChange={() => toggleAccount(account.id)}
                    />
                    <span>
                      <strong>{account.displayName}</strong>
                      <span className="muted"> · {account.accountId}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="destination-block">
          <h3>X</h3>
          {xAccounts.length === 0 ? (
            <div className="empty-dest">
              <p>No X account connected yet.</p>
              <button
                type="button"
                className="btn"
                onClick={() => void onConnectPlatform("x", "X")}
                disabled={action.status === "working"}
              >
                Connect X
              </button>
              <p className="field-hint">
                Paid API tier required for live posting. Use <code>HOOTSUITE_ISH_X_MOCK=1</code> offline.
              </p>
            </div>
          ) : (
            <ul className="account-list">
              {xAccounts.map((account) => (
                <li key={account.id}>
                  <label className="account-option">
                    <input
                      type="checkbox"
                      checked={selectedAccountIds.has(account.id)}
                      onChange={() => toggleAccount(account.id)}
                    />
                    <span>
                      <strong>{account.displayName}</strong>
                      <span className="muted"> · {account.accountId}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="destination-block">
          <h3>YouTube</h3>
          {youTubeAccounts.length === 0 ? (
            <div className="empty-dest">
              <p>No YouTube channel connected yet.</p>
              <button
                type="button"
                className="btn"
                onClick={() => void onConnectPlatform("youtube", "YouTube")}
                disabled={action.status === "working"}
              >
                Connect YouTube
              </button>
              <p className="field-hint">
                Video upload with channel picker. Use <code>HOOTSUITE_ISH_YOUTUBE_MOCK=1</code> offline.
              </p>
            </div>
          ) : (
            <ul className="account-list">
              {youTubeAccounts.map((account) => (
                <li key={account.id}>
                  <label className="account-option">
                    <input
                      type="checkbox"
                      checked={selectedAccountIds.has(account.id)}
                      onChange={() => toggleAccount(account.id)}
                    />
                    <span>
                      <strong>{account.displayName}</strong>
                      <span className="muted"> · {account.accountId}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>

        {(stubPlatforms.length > 0 || otherAccounts.length > 0) && (
          <div className="destination-block">
            <h3>Other day-one platforms</h3>
            {stubPlatforms.length > 0 && (
              <ul className="stub-list">
                {stubPlatforms.map((platform) => (
                  <li key={platform.id} className="stub-row">
                    <div>
                      <strong>{platform.label}</strong>
                      <p>{platform.stubMessage}</p>
                    </div>
                    <span className="badge">Soon</span>
                  </li>
                ))}
              </ul>
            )}
            {otherAccounts.length > 0 && (
              <ul className="account-list spaced">
                {otherAccounts.map((account) => (
                  <li key={account.id}>
                    <label className="account-option disabled">
                      <input type="checkbox" disabled checked={false} />
                      <span>
                        <strong>
                          {platformLabel(account.platform)} · {account.displayName}
                        </strong>
                        <span className="muted"> — adapter not enabled yet</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="actions schedule-actions">
          <button
            type="button"
            className="btn"
            onClick={() => void onPublish()}
            disabled={
              loading ||
              action.status === "working" ||
              selectedAccountIds.size === 0
            }
          >
            Publish now
          </button>
          <label className="field schedule-field">
            <span>Schedule for (local time → stored as UTC)</span>
            <input
              type="datetime-local"
              value={scheduleLocal}
              onChange={(event) => setScheduleLocal(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="btn ghost"
            onClick={() => void onSchedule()}
            disabled={
              loading ||
              action.status === "working" ||
              selectedAccountIds.size === 0
            }
          >
            Schedule
          </button>
          <p className="field-hint">
            Scheduled posts publish while this app is running and this machine is awake.
          </p>
        </div>

        {action.status === "working" && <p className="note">{action.label}</p>}
        {action.status === "ok" && <p className="success">{action.message}</p>}
        {action.status === "error" && <p className="error">{action.message}</p>}
      </section>

      <section className="panel">
        <h2>Per-platform preview</h2>
        <p className="panel-lede">
          Constraint hints from <code>platformConstraints</code> — pass / warn / block before you
          hit publish.
        </p>
        <ul className="preview-list">
          {evaluations.map((evaluation) => {
            const platform = platforms.find((row) => row.id === evaluation.platformId);
            if (!platform) return null;
            const selectedForPlatform = selectedAccounts.filter(
              (row) => row.platform === platform.id,
            );
            return (
              <li key={platform.id} className="preview-card">
                <div className="preview-head">
                  <strong>{platform.label}</strong>
                  <span
                    className={
                      evaluation.ok
                        ? platform.enabled
                          ? "badge ok"
                          : "badge"
                        : "badge bad"
                    }
                  >
                    {!platform.enabled
                      ? "Stubbed"
                      : evaluation.ok
                        ? "Looks good"
                        : "Blocked"}
                  </span>
                </div>
                <p className="preview-meta">
                  Caption {caption.length}/{platform.limits.maxCaptionLength}
                  {mediaSummary.kind !== "none"
                    ? ` · ${mediaSummary.kind}`
                    : " · text-only"}
                  {selectedForPlatform.length > 0
                    ? ` · ${selectedForPlatform.length} selected`
                    : platform.enabled
                      ? " · none selected"
                      : ""}
                </p>
                <p className="preview-hint">{platform.limits.aspectRatioHint}</p>
                {evaluation.issues.length > 0 ? (
                  <ul className="issue-list">
                    {evaluation.issues.map((issue) => (
                      <li
                        key={`${evaluation.platformId}-${issue.message}`}
                        className={issue.level === "error" ? "issue error" : "issue warn"}
                      >
                        {issue.message}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="field-hint">No constraint issues for the current draft.</p>
                )}
                {caption.trim() && (
                  <blockquote className="caption-preview">{caption}</blockquote>
                )}
                {image && platform.supports.image && (
                  <img
                    className="preview-thumb"
                    src={image.previewUrl}
                    alt={`${platform.label} image preview`}
                  />
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
