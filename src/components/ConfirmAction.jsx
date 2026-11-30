import { useEffect, useRef } from 'react';

export default function ConfirmAction({ title, detail, label, onCancel, onConfirm }) {
  const dialog = useRef(null);
  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (trigger?.isConnected) trigger.focus();
    };
  }, []);
  return <dialog className="confirm-action" ref={dialog} aria-labelledby="confirm-title"
    onCancel={event => { event.preventDefault(); onCancel(); }}>
    <h2 id="confirm-title">{title}</h2>
    <p>{detail}</p>
    <div className="organizer-actions">
      <button className="button" autoFocus onClick={onCancel}>Cancel</button>
      <button className="button button-primary" onClick={onConfirm}>{label}</button>
    </div>
  </dialog>;
}
