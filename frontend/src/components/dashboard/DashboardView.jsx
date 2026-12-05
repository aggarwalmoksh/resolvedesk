import React, { useMemo, useState } from 'react';
import { ArrowUpRight, CheckCircle2, Clock3, Inbox, LoaderCircle } from 'lucide-react';
import { Link, useOutletContext } from 'react-router-dom';
import { motion, useReducedMotion } from 'motion/react';
import { useData } from '../../context/DataContext';
import { useAuth } from '../../context/AuthContext';
import { CATEGORY_LABEL, PRIORITY_LABEL } from '../../lib/format';
import { ease, MetricNumber, Segments } from '../../workspace/controls';

import { ComplaintActivity } from './ComplaintActivity';

const format = new Intl.NumberFormat();
const shortDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const fullDay = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' });
const priorityLevels = ['urgent', 'high', 'medium', 'low'];
const isResolved = ({ status }) => status === 'resolved' || status === 'closed';

function dayKey(date) {
  return [date.getFullYear(), date.getMonth(), date.getDate()].join('-');
}

function getDays(length) {
  const today = new Date();
  return Array.from({ length }, (_, index) => ({
    date: new Date(today.getFullYear(), today.getMonth(), today.getDate() - length + index + 1),
    count: 0,
  }));
}

function VolumeChart({ days }) {
  const [active, setActive] = useState(null);
  const reduce = useReducedMotion();
  const max = Math.max(4, Math.ceil(Math.max(...days.map(day => day.count)) / 4) * 4);
  const current = days[active];

  return (
    <section className="rd-panel rd-volume" aria-labelledby="volume-heading">
      <div className="rd-panel-heading">
        <div><h2 id="volume-heading">Complaint volume</h2><p>{format.format(days.reduce((sum, day) => sum + day.count, 0))} received in this period</p></div>
        <div className="rd-chart-readout" aria-live="polite">{current
          ? <>{shortDay.format(current.date)} <strong>{format.format(current.count)}</strong></>
          : <><span className="rd-dot" /> Received</>}</div>
      </div>
      <div className="rd-plot">
        <div className="rd-gridlines" aria-hidden>{[1, .75, .5, .25, 0].map(level => <div key={level}><span>{format.format(max * level)}</span></div>)}</div>
        <div className="rd-bars" onMouseLeave={() => setActive(null)}>
          {days.map(({ date, count }, index) => (
            <button type="button" key={dayKey(date)} aria-label={`${fullDay.format(date)}, ${count} complaints`}
              onFocus={() => setActive(index)} onBlur={() => setActive(null)}
              onMouseEnter={() => setActive(index)} onClick={() => setActive(index)}
              data-active={active === index}>
              <motion.span key={count} initial={reduce ? false : { scaleY: 0 }}
                animate={{ scaleY: 1 }} transition={{ duration: .36, delay: reduce ? 0 : Math.min(index * .03, .27), ease }}
                style={{ height: count ? `${count / max * 100}%` : '2px' }} />
            </button>
          ))}
        </div>
      </div>
      <div className="rd-dates" aria-hidden>{[0, Math.floor(days.length / 2), days.length - 1].map(i => <span key={i}>{shortDay.format(days[i].date)}</span>)}</div>
    </section>
  );
}

import {WorkspaceChat} from "./WorkspaceChat";

export function DashboardView({ onSelectComplaint } = {}) {
  const route = useOutletContext();
  const { complaints, complaintError, refreshAll } = useData();
  const { user, org } = useAuth();
  return <><ComplaintInsights complaints={complaints} all={['owner', 'admin'].includes(user?.role)}
    complaintError={complaintError} refreshAll={refreshAll} onSelect={onSelectComplaint || route?.onSelectComplaint} /><WorkspaceChat key={org?.id}/></>;
}

function Breakdown({ title, entries, total, priority = false }) {
  return <section className="rd-panel rd-breakdown">
    <div className="rd-panel-heading"><h2>{title}</h2></div>
    <ul>{entries.map(([key, label, count]) => <li key={key}>
      <span className={priority ? 'rd-priority' : undefined} data-priority={priority ? key : undefined}>{label}</span>
      <strong>{format.format(count)}</strong>
      <progress aria-label={`${label} share of complaints`} value={count} max={total || 1} data-priority={priority ? key : undefined} />
    </li>)}</ul>
  </section>;
}

export function ComplaintInsights({ complaints, all, complaintError, refreshAll, demo = false, onSelect }) {
  const [period, setPeriod] = useState(14);
  const { days, total, categories, priorities } = useMemo(() => {
    const days = getDays(period);
    const lookup = new Map(days.map(day => [dayKey(day.date), day]));
    const categories = Object.fromEntries(Object.keys(CATEGORY_LABEL).map(category => [category, 0]));
    const priorities = { urgent: 0, high: 0, medium: 0, low: 0, unset: 0 };
    let total = 0;
    for (const complaint of complaints) {
      const day = lookup.get(dayKey(new Date(complaint.created_at)));
      if (!day) continue;
      day.count++;
      total++;
      const priority = complaint.priority === 'normal' ? 'medium' : complaint.priority;
      priorities[priorityLevels.includes(priority) ? priority : 'unset']++;
      const category = Object.hasOwn(categories, complaint.category) ? complaint.category : 'other';
      categories[category]++;
    }
    return { days, total, priorities, categories };
  }, [complaints, period]);

  const metrics = [
    ['Total complaints', complaints.length, Inbox],
    ['Total solved', complaints.filter(isResolved).length, CheckCircle2],
    ['Pending', complaints.filter(item => item.status === 'pending').length, Clock3],
    ['In progress', complaints.filter(item => item.status === 'in_progress').length, LoaderCircle],
  ];

  return (
    <div className="rd-dashboard">
      <header className="rd-dashboard-heading">
        <div><h1>Complaint dashboard</h1><p>{all ? 'Complaints across your workspace' : 'Complaints in your inbox'}</p></div>
        <Segments label="Chart date range" value={period} onChange={setPeriod} options={[[7, '7 days'], [14, '14 days'], [30, '30 days']]} />
      </header>
      {complaintError && <div className="rd-notice" role="alert">Couldn’t load the latest complaints. <button type="button" onClick={refreshAll}>Retry</button></div>}
      <div className="rd-metrics rd-dashboard-metrics">{metrics.map(([label, value, Icon]) => <div key={label}>
        <span>{label}</span><Icon aria-hidden /><strong>{complaintError && !complaints.length ? '—' : <MetricNumber value={value} format={format} />}</strong>
      </div>)}</div>
      <div className="rd-dashboard-body">
        <VolumeChart key={period} days={days} />
        <section className="rd-panel rd-latest">
          <div className="rd-panel-heading"><h2>Latest complaints</h2>{!demo && <Link to="/app/inbox" aria-label="Open inbox"><ArrowUpRight aria-hidden /></Link>}</div>
          <ComplaintActivity complaints={complaints} onSelect={onSelect} />
        </section>
      </div>
      <div className="rd-dashboard-breakdowns">
        <Breakdown title="Complaints by category" total={total} entries={Object.entries(CATEGORY_LABEL).map(([key, label]) => [key, label, categories[key]])} />
        <Breakdown title="Complaints by priority" total={total} priority entries={[...priorityLevels, 'unset'].map(key => [key, PRIORITY_LABEL[key] || 'Unset', priorities[key]])} />
      </div>
    </div>
  );
}
