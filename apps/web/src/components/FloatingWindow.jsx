/**
 * FloatingWindow — displays an external URL in a draggable/resizable iframe overlay.
 *
 * LLM usage: call from any tool or script execution via:
 *   window.openFloatingWindow(url, title?)
 *
 * Example:
 *   window.openFloatingWindow("https://docs.autark.ai", "Autark Docs")
 *   window.openFloatingWindow("https://example.com")
 *
 * The window is fixed-position with z-index 100, so it stays on top of the UI.
 * Multiple windows can be open simultaneously. Close via the × button on the bar.
 */
import { useState, useRef, useCallback } from 'react';

export default function FloatingWindow({ id, url, title, onClose }) {
  const [pos, setPos] = useState({ x: 120, y: 80 });
  const [size, setSize] = useState({ w: 520, h: 400 });
  const dragging = useRef(false);
  const dragStart = useRef({ x: 0, y: 0, px: 0, py: 0 });
  const resizing = useRef(false);
  const resizeStart = useRef({ x: 0, y: 0, pw: 0, ph: 0 });

  const handleMouseDown = useCallback((e) => {
    dragging.current = true;
    dragStart.current = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y };
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }, [pos]);

  const onMouseMove = useCallback((e) => {
    if (dragging.current) {
      setPos({
        x: dragStart.current.px + e.clientX - dragStart.current.x,
        y: dragStart.current.py + e.clientY - dragStart.current.y,
      });
    }
    if (resizing.current) {
      setSize({
        w: Math.max(200, resizeStart.current.pw + e.clientX - resizeStart.current.x),
        h: Math.max(150, resizeStart.current.ph + e.clientY - resizeStart.current.y),
      });
    }
  }, []);

  const onMouseUp = useCallback(() => {
    dragging.current = false;
    resizing.current = false;
    document.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('mouseup', onMouseUp);
  }, [onMouseMove]);

  const handleResizeDown = useCallback((e) => {
    e.stopPropagation();
    resizing.current = true;
    resizeStart.current = { x: e.clientX, y: e.clientY, pw: size.w, ph: size.h };
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }, [size, onMouseMove, onMouseUp]);

  return (
    <div className="floating-window" style={{ left: pos.x, top: pos.y, width: size.w, height: size.h }}>
      <div className="floating-window__bar" onMouseDown={handleMouseDown}>
        <span className="floating-window__title">{title || url}</span>
        <div className="floating-window__actions">
          <button className="floating-window__reload" onClick={() => {
            const iframe = document.getElementById(`fw-iframe-${id}`);
            if (iframe) iframe.src = iframe.src;
          }} title="Reload">↻</button>
          <button className="floating-window__close" onClick={() => onClose(id)} title="Close">×</button>
        </div>
      </div>
      <iframe id={`fw-iframe-${id}`} className="floating-window__iframe" src={url} sandbox="allow-scripts allow-same-origin allow-forms allow-popups" />
      <div className="floating-window__resize" onMouseDown={handleResizeDown} />
    </div>
  );
}
