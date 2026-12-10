import type { MetaOptions } from "../../../electron/ipc";
import { IdentityRow } from "./AdvancedPanel";
import { BatchFiles } from "./BatchFiles";
import { RunButton } from "./RunButton";

/**
 * The settings column of the metadata mode: the files, the one setting that
 * applies to them, and Run. No count, format or «Дополнительно» — every file
 * is rendered once, as it is, so there is nothing else to choose.
 */
export function MetaPanel({
  files,
  value,
  running,
  onPick,
  onAdd,
  onRemove,
  onClear,
  onChange,
  onRun,
  onStop,
}: {
  files: string[];
  value: MetaOptions;
  running: boolean;
  onPick: () => void;
  onAdd: (paths: string[]) => void;
  onRemove: (path: string) => void;
  onClear: () => void;
  onChange: (v: MetaOptions) => void;
  onRun: () => void;
  onStop: () => void;
}) {
  return (
    <div className="meta-panel">
      <p className="mode-note">
        Картинка и звук не меняются — каждый файл рендерится один раз, с новыми метаданными.
      </p>
      <BatchFiles
        files={files}
        locked={running}
        onPick={onPick}
        onAdd={onAdd}
        onRemove={onRemove}
        onClear={onClear}
      />
      {/* Not `.advanced`: that box clips, and here the identity row is the
          first one, so its tip opens upward over the list instead. */}
      {/* Locked while a batch runs, like the list above: the running batch
          took its settings at Run, and a change here would not reach it. */}
      <div className="meta-box">
        <IdentityRow
          value={value.identity}
          onChange={(identity) => onChange({ ...value, identity })}
          disabled={running}
        />
        {/* As in the uniquifier, the mark is offered only where it means
            something; a photo in the batch simply does not get it. */}
        {value.identity === "iphone" && (
          <label className="adv-row">
            <span className="adv-label-stack">
              Метка CapCut
              <span className="adv-hint">только для видео</span>
            </span>
            <input
              className="switch"
              aria-label="Метка CapCut"
              type="checkbox"
              checked={value.capcutMark}
              disabled={running}
              onChange={(e) => onChange({ ...value, capcutMark: e.target.checked })}
            />
          </label>
        )}
      </div>
      <RunButton
        label="Сменить метаданные"
        disabled={files.length === 0}
        running={running}
        onClick={onRun}
        onStop={onStop}
      />
    </div>
  );
}
