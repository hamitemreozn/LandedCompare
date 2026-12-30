import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { CANONICAL_UNITS, unitLabel } from './units'

/**
 * A unit inside a table: the known units by name, or the company's own typed
 * as text. A translated name typed or picked is stored as its canonical code,
 * so "Kutu" and "Box" are one unit.
 */
export function UnitCell({ label, value, onChange, error, disabled }: {
  readonly label: string
  readonly value: string
  readonly onChange: (value: string) => void
  readonly error?: string
  readonly disabled?: boolean
}) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <>
      <input
        className="input input--unit" aria-label={label} list={`${id}-units`} value={unitLabel(value, t)} disabled={disabled} autoComplete="off"
        aria-invalid={error !== undefined ? true : undefined}
        aria-describedby={error !== undefined ? `${id}-error` : undefined}
        onChange={(event) => {
          const typed = event.target.value
          onChange(CANONICAL_UNITS.find((unit) => unitLabel(unit, t) === typed) ?? typed)
        }}
      />
      <datalist id={`${id}-units`}>{CANONICAL_UNITS.map((unit) => <option key={unit} value={unitLabel(unit, t)} />)}</datalist>
      {error !== undefined ? <span className="field__error" id={`${id}-error`}>{error}</span> : null}
    </>
  )
}
