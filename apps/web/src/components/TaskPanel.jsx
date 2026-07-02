import { useState, useEffect } from 'react';
import { getTasks } from '../api';

export default function TaskPanel() {
  const [tasks, setTasks] = useState([]);

  useEffect(() => {
    (async () => { try { setTasks(await getTasks()); } catch { setTasks([]); } })();
  }, []);

  return (
    <div className="task-panel">
      <div className="task-panel__header">
        <span className="task-panel__title">TASKS</span>
        <span className="task-panel__count">{tasks.length}</span>
      </div>
      <div className="task-panel__list">
        {tasks.length === 0 && <div className="task-panel__empty">No tasks</div>}
        {tasks.map(t => (
          <div key={t.id} className={`task-item ${t.enabled ? '' : 'task-item--disabled'}`}>
            <div className="task-item__head">
              <span className="task-item__name">{t.name}</span>
              <div className={`task-item__dot ${t.enabled ? 'task-item__dot--on' : ''}`} />
            </div>
            <div className="task-item__schedule">{t.schedule}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
