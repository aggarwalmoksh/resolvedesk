import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';

export function holdActionResult() {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  return new Promise(resolve => window.setTimeout(resolve, reduced ? 250 : 550));
}

export function ActionButton({
  to, className = 'rd-primary', type = 'button', label, hover, pressed = 'Opening…',
  icon: Icon = ArrowRight, effect = 'advance', pending, success, state, disabled, onClick, ...props
}) {
  const [activated, setActivated] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [copyWidth, setCopyWidth] = useState(null);
  const copyRef = useRef(null);
  const reset = useRef(null);
  useEffect(() => () => window.clearTimeout(reset.current), []);
  const visibleState = state || (activated ? 'pressed' : 'idle');
  const copyState = visibleState === 'idle' && !disabled && (hovered || focused) ? 'hover' : visibleState;

  useLayoutEffect(() => {
    const copy = copyRef.current?.querySelector(`[data-copy="${copyState}"]`);
    if (!copy) return;
    const measure = () => setCopyWidth(copy.offsetWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(copy);
    return () => observer.disconnect();
  }, [copyState, label, hover, pressed, pending, success]);

  function activate(event) {
    if (type !== 'submit' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      setActivated(true);
      window.clearTimeout(reset.current);
      reset.current = window.setTimeout(() => setActivated(false), 350);
    }
    onClick?.(event);
  }

  const current = state === 'success' && success ? success : state === 'pending' && pending ? pending : label;
  const Element = to ? Link : 'button';
  return <Element {...(to ? { to } : { type, disabled: disabled || Boolean(state) })} {...props}
    className={`${className} rd-action-button`} data-state={visibleState} onClick={activate} data-effect={effect}
    onPointerEnter={event => { if (event.pointerType !== 'touch') setHovered(true); }}
    onPointerLeave={() => setHovered(false)}
    onFocus={event => setFocused(event.currentTarget.matches(':focus-visible'))}
    onBlur={() => setFocused(false)}
    aria-label={current} aria-busy={state === 'pending' || undefined}>
    <span ref={copyRef} className="rd-action-copy" style={{ width: copyWidth ?? undefined }} aria-hidden="true">
      <span data-copy="idle">{label}</span>
      <span data-copy="hover">{hover || label}</span>
      <span data-copy="pressed">{pressed}</span>
      {pending && <span data-copy="pending" key={state === 'pending' ? 'active-pending' : 'pending'}>{pending}</span>}
      {success && <span data-copy="success" key={state === 'success' ? 'active-success' : 'success'}>{success}</span>}
    </span>
    <span className="rd-action-icon" key={visibleState} aria-hidden="true">
      {state === 'success' ? <Check /> : <Icon />}
    </span>
  </Element>;
}
