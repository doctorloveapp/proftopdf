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
  return (
    <fieldset className="output-mode-picker" disabled={disabled || locked}>
      <legend>Che documento vuoi creare?</legend>
      <div className="output-mode-options">
        {(
          [
            [
              "summary",
              "Riassunto",
              "Appunti organizzati in capitoli, concetti chiave e glossario.",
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
