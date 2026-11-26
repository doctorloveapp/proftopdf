import type { OutputMode } from "@/lib/shared/types";

export default function OutputModePicker({
  value,
  disabled,
  locked,
  onChange,
}: {
  value: OutputMode;
  disabled?: boolean;
  locked?: boolean;
  onChange: (mode: OutputMode) => void;
}) {
  if (value === "summary" && locked)
    return (
      <p className="local-note">
        Documento creato con una versione precedente. Le nuove lezioni usano i
        formati Lezione o Sbobinatura.
      </p>
    );
  return (
    <fieldset className="output-mode-picker" disabled={disabled || locked}>
      <legend>Che documento vuoi creare?</legend>
      <div className="output-mode-options">
        {(
          [
            [
              "lesson",
              "Lezione",
              "Lezione completa con correzioni motivate, approfondimenti e domande di ripasso. Include il PDF della sbobinatura.",
            ],
            [
              "transcript",
              "Sbobinatura",
              "Trascrizione integrale in PDF, senza riassunto né riscrittura.",
            ],
          ] as const
        ).map(([mode, title, description]) => (
          <label
            key={mode}
            className={`output-mode-option ${value === mode ? "is-selected" : ""}`}
          >
            <input
              type="radio"
              name="output-mode"
              value={mode}
              checked={value === mode}
              onChange={() => onChange(mode)}
            />
            <span>
              <strong>{title}</strong>
              <small>{description}</small>
            </span>
          </label>
        ))}
      </div>
      {locked && (
        <p className="local-note">
          Formato salvato per questa lezione. Per scegliere un altro formato,
          crea una nuova lezione.
        </p>
      )}
    </fieldset>
  );
}
