/** A small row of mutually exclusive choices: language, appearance. */
export function Toggle<T extends string>({ labelledBy, label, value, options, onChange }: {
  readonly labelledBy?: string
  readonly label?: string
  readonly value: T
  readonly options: readonly { readonly value: T; readonly label: string }[]
  readonly onChange: (value: T) => void
}) {
  return (
    <div className="locale-switch" role="group" aria-labelledby={labelledBy} aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" className="locale-switch__option" aria-pressed={value === option.value} onClick={() => onChange(option.value)}>{option.label}</button>
      ))}
    </div>
  )
}
