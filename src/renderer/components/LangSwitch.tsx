import { useId } from "react";
import { m, type Lang } from "../../i18n";
import { Segmented } from "./AdvancedPanel";

const LANG_CODES = ["en", "ru"] as const;
// Each language's own name: the buttons read the same whichever one is on.
const LANG_LABELS: Record<Lang, string> = { en: "EN", ru: "RU" };

/** The interface language, in the style of the mode switch. Never locked: it
 *  changes texts only, so it is safe while a batch runs. */
export function LangSwitch({ value, onChange }: { value: Lang; onChange: (lang: Lang) => void }) {
  const labelId = useId();
  return (
    <div className="lang-switch">
      <span id={labelId} className="sr-only">{m().language.label}</span>
      <Segmented className="seg-lang" labelId={labelId} modes={LANG_CODES} labels={LANG_LABELS} value={value} onChange={onChange} />
    </div>
  );
}
