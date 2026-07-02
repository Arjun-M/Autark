import useClock from '../hooks/useClock';

export default function StatusBar({ connected, page, onNavigate }) {
  const { time, date } = useClock();
  return (
    <header className="statusbar">
      <div className="brand" onClick={() => onNavigate('dashboard')} style={{ cursor: 'pointer' }}>
        <span className="brand__mark">AUTARK</span>
        <span className="brand__sub">AUTONOMOUS UNIFIED TASK AGENT RUNTIME KERNEL</span>
      </div>
      <div className="clock">
        <span className="clock__time">{time}</span>
        <span className="clock__date">{date}</span>
      </div>
    </header>
  );
}
