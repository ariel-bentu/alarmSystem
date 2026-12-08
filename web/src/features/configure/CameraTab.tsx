import { useState, useEffect } from "react";
import { updateDoc } from "firebase/firestore";
import { useProject } from "@/app/ProjectProvider";
import { projectDoc } from "@/lib/firestore";
import { useT } from "@/i18n/I18nProvider";
import { useToast } from "@/lib/useToast";
import { validateNvrSettings, type NvrMode, type JudgeProvider } from "./cameraSettings";
import { ALL_CHANNELS } from "@/features/explore/cameraNames";

export default function CameraTab() {
  const t = useT();
  const { project, reloadProject } = useProject();
  const projectId = project?.id ?? "";

  const [nvrMode, setNvrMode] = useState<NvrMode>(project?.nvrMode ?? "off");
  const [nvrHost, setNvrHost] = useState(project?.nvrHost ?? "");
  const [nvrPort, setNvrPort] = useState<string>(
    project?.nvrPort != null ? String(project.nvrPort) : ""
  );
  const [nvrUser, setNvrUser] = useState(project?.nvrUser ?? "");
  // Write-only-style: never pre-filled from the project doc, so the current
  // saved password is never echoed back into the DOM.
  const [nvrPassword, setNvrPassword] = useState("");
  const [captureCooldownSec, setCaptureCooldownSec] = useState<string>(
    project?.captureCooldownSec != null ? String(project.captureCooldownSec) : "30"
  );
  const [snapshotRetentionDays, setSnapshotRetentionDays] = useState<string>(
    project?.snapshotRetentionDays != null
      ? String(project.snapshotRetentionDays)
      : "7"
  );
  const [judgeProvider, setJudgeProvider] = useState<JudgeProvider>(
    project?.judgeProvider ?? "null"
  );
  const [judgeModel, setJudgeModel] = useState(project?.judgeModel ?? "");
  const [judgePrompt, setJudgePrompt] = useState(project?.judgePrompt ?? "");
  // All 8 channels are editable here, named or not, so cameras can be named
  // before any snapshot exists. (The Events gallery also edits names, but only
  // the channels in the snapshot you are looking at.)
  const [cameraNames, setCameraNames] = useState<Record<string, string>>(
    () => ({ ...(project?.cameraNames ?? {}) })
  );

  // Saved on change, NOT part of the Save-button form below: a checkbox edit
  // is complete the moment it is ticked (the project-wide convention — see
  // NotificationsTab's save-model note), and keeping it out of the form means
  // Save never rewrites it from stale local state. Absent = true.
  const [captureWhenDisarmed, setCaptureWhenDisarmed] = useState(
    project?.captureWhenDisarmed !== false
  );
  const [cameraTrigger, setCameraTrigger] = useState<"off" | "observe">(
    project?.cameraTrigger ?? "off"
  );
  const [instantBusy, setInstantBusy] = useState(false);
  const { toast, showToast } = useToast();

  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setCaptureWhenDisarmed(project?.captureWhenDisarmed !== false);
  }, [project?.captureWhenDisarmed]);

  useEffect(() => {
    setCameraTrigger(project?.cameraTrigger ?? "off");
  }, [project?.cameraTrigger]);

  // Saved on change, like captureWhenDisarmed above.
  const changeCameraTrigger = async (next: "off" | "observe") => {
    if (!projectId) return;
    const previous = cameraTrigger;
    setCameraTrigger(next);
    setInstantBusy(true);
    setError(null);
    try {
      await updateDoc(projectDoc(projectId), { cameraTrigger: next });
      await reloadProject();
      showToast(t("common.saved"));
    } catch (e) {
      setCameraTrigger(previous);
      setError(e instanceof Error ? e.message : t("settings.saveFailed"));
    } finally {
      setInstantBusy(false);
    }
  };

  const toggleCaptureWhenDisarmed = async (next: boolean) => {
    if (!projectId) return;
    const previous = captureWhenDisarmed;
    setCaptureWhenDisarmed(next);
    setInstantBusy(true);
    setError(null);
    try {
      await updateDoc(projectDoc(projectId), { captureWhenDisarmed: next });
      await reloadProject();
      showToast(t("common.saved"));
    } catch (e) {
      setCaptureWhenDisarmed(previous);
      setError(e instanceof Error ? e.message : t("settings.saveFailed"));
    } finally {
      setInstantBusy(false);
    }
  };

  // Stable key for the saved names, so the sync effect below re-runs only when
  // their CONTENT changes — see the note on its deps array.
  const savedCameraNamesKey = JSON.stringify(project?.cameraNames ?? {});

  useEffect(() => {
    setNvrMode(project?.nvrMode ?? "off");
    setNvrHost(project?.nvrHost ?? "");
    setNvrPort(project?.nvrPort != null ? String(project.nvrPort) : "");
    setNvrUser(project?.nvrUser ?? "");
    setNvrPassword("");
    setCaptureCooldownSec(
      project?.captureCooldownSec != null ? String(project.captureCooldownSec) : "30"
    );
    setSnapshotRetentionDays(
      project?.snapshotRetentionDays != null
        ? String(project.snapshotRetentionDays)
        : "7"
    );
    setJudgeProvider(project?.judgeProvider ?? "null");
    setJudgeModel(project?.judgeModel ?? "");
    setJudgePrompt(project?.judgePrompt ?? "");
    setCameraNames({ ...(project?.cameraNames ?? {}) });
    // cameraNames is keyed on its SERIALIZED form below, not the object: the
    // project doc arrives from a live onSnapshot, so a fresh object identity on
    // every snapshot would re-clobber what the user is typing.
  }, [
    project?.nvrMode,
    project?.nvrHost,
    project?.nvrPort,
    project?.nvrUser,
    project?.captureCooldownSec,
    project?.snapshotRetentionDays,
    project?.judgeProvider,
    project?.judgeModel,
    project?.judgePrompt,
    savedCameraNamesKey,
  ]);

  const handleSave = async () => {
    if (!projectId) return;
    setError(null);
    setSaved(false);

    const result = validateNvrSettings({
      nvrMode,
      nvrHost,
      nvrPort: nvrPort === "" ? undefined : Number(nvrPort),
      nvrUser,
      // An empty password field means "leave unchanged" — only sent when
      // the user actually typed one, so re-saving other fields never wipes
      // the stored credential.
      nvrPassword: nvrPassword === "" ? project?.nvrPassword : nvrPassword,
      captureCooldownSec:
        captureCooldownSec === "" ? undefined : Number(captureCooldownSec),
      snapshotRetentionDays:
        snapshotRetentionDays === "" ? undefined : Number(snapshotRetentionDays),
      judgeProvider,
      judgeModel,
      judgePrompt,
      cameraNames,
    });

    if (!result.ok) {
      setError(result.error);
      return;
    }

    setSaving(true);
    try {
      await updateDoc(projectDoc(projectId), { ...result.value });
      await reloadProject();
      setNvrPassword("");
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <section className="card">
        <div className="stack">
          <div className="field">
            <label className="field__label" htmlFor="camera-nvr-mode">
              {t("cfg.camera.mode")}
            </label>
            <select
              id="camera-nvr-mode"
              className="input"
              value={nvrMode}
              onChange={(e) => setNvrMode(e.target.value as NvrMode)}
            >
              <option value="off">{t("cfg.camera.modeOff")}</option>
              <option value="capture">{t("cfg.camera.modeCapture")}</option>
              <option value="capture+judge">
                {t("cfg.camera.modeCaptureJudge")}
              </option>
            </select>
            <p className="muted">{t("cfg.camera.modeHelp")}</p>
          </div>

          <div className="field">
            <label className="field__label" htmlFor="camera-nvr-host">
              {t("cfg.camera.host")}
            </label>
            <input
              id="camera-nvr-host"
              className="input"
              type="text"
              value={nvrHost}
              onChange={(e) => setNvrHost(e.target.value)}
              placeholder={t("cfg.camera.hostPlaceholder")}
            />
            <p className="muted">{t("cfg.camera.hostHelp")}</p>
          </div>

          <div className="field">
            <label className="field__label" htmlFor="camera-nvr-port">
              {t("cfg.camera.port")}
            </label>
            <input
              id="camera-nvr-port"
              className="input input--narrow"
              type="number"
              min={1}
              max={65535}
              value={nvrPort}
              onChange={(e) => setNvrPort(e.target.value)}
            />
            <p className="muted">{t("cfg.camera.portHelp")}</p>
          </div>

          <div className="field">
            <label className="field__label" htmlFor="camera-nvr-user">
              {t("cfg.camera.user")}
            </label>
            <input
              id="camera-nvr-user"
              className="input"
              type="text"
              value={nvrUser}
              onChange={(e) => setNvrUser(e.target.value)}
              autoComplete="off"
            />
          </div>

          <div className="field">
            <label className="field__label" htmlFor="camera-nvr-password">
              {t("cfg.camera.password")}
            </label>
            <input
              id="camera-nvr-password"
              className="input"
              type="password"
              value={nvrPassword}
              onChange={(e) => setNvrPassword(e.target.value)}
              placeholder={
                project?.nvrPassword
                  ? t("cfg.camera.passwordUnchanged")
                  : undefined
              }
              autoComplete="new-password"
            />
          </div>

          <div className="field">
            <label className="field__label" htmlFor="camera-cooldown">
              {t("cfg.camera.cooldown")}
            </label>
            <input
              id="camera-cooldown"
              className="input input--narrow"
              type="number"
              min={5}
              value={captureCooldownSec}
              onChange={(e) => setCaptureCooldownSec(e.target.value)}
            />
            <p className="muted">{t("cfg.camera.cooldownHelp")}</p>
          </div>

          <div className="field">
            <label className="check">
              <input
                type="checkbox"
                checked={captureWhenDisarmed}
                disabled={instantBusy}
                onChange={(e) => void toggleCaptureWhenDisarmed(e.target.checked)}
              />
              <span>{t("cfg.camera.captureWhenDisarmed")}</span>
            </label>
            <p className="muted">{t("cfg.camera.captureWhenDisarmedHelp")}</p>
          </div>

          <div className="field">
            <label className="field__label" htmlFor="camera-trigger">
              {t("cfg.camera.cameraTrigger")}
            </label>
            <select
              id="camera-trigger"
              value={cameraTrigger}
              disabled={instantBusy}
              onChange={(e) => void changeCameraTrigger(e.target.value as "off" | "observe")}
            >
              <option value="off">{t("cfg.camera.cameraTriggerOff")}</option>
              <option value="observe">{t("cfg.camera.cameraTriggerObserve")}</option>
            </select>
            <p className="muted">{t("cfg.camera.cameraTriggerHelp")}</p>
          </div>

          <div className="field">
            <label className="field__label" htmlFor="camera-retention">
              {t("cfg.camera.retention")}
            </label>
            <input
              id="camera-retention"
              className="input input--narrow"
              type="number"
              min={1}
              value={snapshotRetentionDays}
              onChange={(e) => setSnapshotRetentionDays(e.target.value)}
            />
            <p className="muted">{t("cfg.camera.retentionHelp")}</p>
          </div>

          <div className="field">
            <span className="field__label">{t("cfg.camera.names")}</span>
            <div className="stack" style={{ gap: "var(--sp-2)" }}>
              {ALL_CHANNELS.map((n) => (
                <label key={n} className="row" style={{ gap: "var(--sp-2)" }}>
                  <span className="muted" style={{ minWidth: "5.5rem" }}>
                    {t("cfg.camera.channelN", { channel: n })}
                  </span>
                  <input
                    className="input"
                    value={cameraNames[String(n)] ?? ""}
                    placeholder={t("cfg.camera.namePlaceholder", { channel: n })}
                    maxLength={40}
                    onChange={(e) =>
                      setCameraNames((prev) => ({
                        ...prev,
                        [String(n)]: e.target.value,
                      }))
                    }
                  />
                </label>
              ))}
            </div>
            <p className="muted">{t("cfg.camera.namesHelp")}</p>
          </div>

          <div className="field">
            <label className="field__label" htmlFor="camera-judge-provider">
              {t("cfg.camera.judgeProvider")}
            </label>
            <select
              id="camera-judge-provider"
              className="input"
              value={judgeProvider}
              onChange={(e) => setJudgeProvider(e.target.value as JudgeProvider)}
            >
              <option value="null">{t("cfg.camera.judgeProviderOff")}</option>
              <option value="claude">{t("cfg.camera.judgeProviderClaude")}</option>
              <option value="gemini">{t("cfg.camera.judgeProviderGemini")}</option>
              <option value="gemini-decision">{t("cfg.camera.judgeProviderDecision")}</option>
            </select>
            {nvrMode === "capture+judge" && judgeProvider === "null" && (
              <p className="banner banner--warn">
                {t("cfg.camera.judgeRequiredWarn")}
              </p>
            )}
            {judgeProvider !== "null" && (
              <p className="muted">{t("cfg.camera.judgeKeyHint")}</p>
            )}
          </div>

          <div className="field">
            <label className="field__label" htmlFor="camera-judge-model">
              {t("cfg.camera.judgeModel")}
            </label>
            <input
              id="camera-judge-model"
              className="input"
              type="text"
              value={judgeModel}
              onChange={(e) => setJudgeModel(e.target.value)}
              // Placeholder tracks the selected provider: a Claude model name
              // suggested while Gemini is picked would be actively misleading.
              placeholder={
                judgeProvider === "gemini"
                  ? t("cfg.camera.judgeModelPlaceholderGemini")
                  : judgeProvider === "gemini-decision"
                    ? t("cfg.camera.judgeModelPlaceholderDecision")
                    : t("cfg.camera.judgeModelPlaceholder")
              }
            />
          </div>

          <div className="field">
            <label className="field__label" htmlFor="camera-judge-prompt">
              {t("cfg.camera.judgePrompt")}
            </label>
            <textarea
              id="camera-judge-prompt"
              className="input"
              rows={4}
              value={judgePrompt}
              onChange={(e) => setJudgePrompt(e.target.value)}
              placeholder={t("cfg.camera.judgePromptPlaceholder")}
            />
          </div>

          {error && <p className="badge badge--danger">{error}</p>}
          {saved && !error && <p className="muted">{t("cfg.camera.saved")}</p>}

          <div>
            <button
              type="button"
              className="btn btn--primary"
              disabled={saving}
              onClick={() => void handleSave()}
            >
              {t("common.save")}
            </button>
          </div>
        </div>
      </section>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
