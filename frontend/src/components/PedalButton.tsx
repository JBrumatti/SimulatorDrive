import { useEffect, useRef } from "react";

interface PedalButtonProps {
  label: string;
  pedal: "accelerator" | "brake";
  pressed: boolean;
  disabled: boolean;
  onPress: () => void;
  onRelease: () => void;
}

/** A held control, with independent pointer and keyboard lifetimes. */
export function PedalButton({ label, pedal, pressed, disabled, onPress, onRelease }: PedalButtonProps) {
  const pointer = useRef<number | null>(null);
  const key = useRef<string | null>(null);
  const release = useRef(onRelease);
  release.current = onRelease;

  useEffect(() => {
    if (disabled) {
      pointer.current = null;
      key.current = null;
    }
  }, [disabled]);
  useEffect(() => () => {
    if (pointer.current !== null || key.current !== null) release.current();
  }, []);

  return (
    <button type="button" className={`pedal pedal-${pedal}`} disabled={disabled}
      aria-label={label} aria-pressed={pressed}
      onContextMenu={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        if (disabled || event.button !== 0 || pointer.current !== null || key.current !== null) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        pointer.current = event.pointerId;
        onPress();
      }}
      onPointerUp={(event) => {
        if (pointer.current !== event.pointerId) return;
        pointer.current = null;
        onRelease();
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onPointerCancel={(event) => {
        if (pointer.current !== event.pointerId) return;
        pointer.current = null;
        onRelease();
      }}
      onLostPointerCapture={(event) => {
        if (pointer.current !== event.pointerId) return;
        pointer.current = null;
        onRelease();
      }}
      onKeyDown={(event) => {
        if (event.key !== " " && event.key !== "Enter") return;
        event.preventDefault();
        if (disabled || event.repeat || key.current !== null || pointer.current !== null) return;
        key.current = event.key;
        onPress();
      }}
      onKeyUp={(event) => {
        if (key.current !== event.key) return;
        event.preventDefault();
        key.current = null;
        onRelease();
      }}
      onBlur={() => {
        if (key.current === null) return;
        key.current = null;
        onRelease();
      }}>
      <span className="pedal-grooves" aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
