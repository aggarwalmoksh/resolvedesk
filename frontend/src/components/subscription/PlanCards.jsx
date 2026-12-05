import React from 'react';
import { Check, CheckCircle2, ShieldCheck } from 'lucide-react';
import { PLAN_CATALOG } from '../../../../shared/plans';
import { formatMoney } from '../../lib/format';
import { PriceRoll } from '../../ui/PriceRoll';
import { Segments } from '../../workspace/controls';

const growthPlan = PLAN_CATALOG.find(plan => plan.id === 'growth');
const yearlySavings = (growthPlan.price_monthly - growthPlan.price_annual_monthly) * 12;

const yearlyDiscount = Math.round(yearlySavings / (growthPlan.price_monthly * 12) * 100);

export function BillingPeriod({ annual, onChange }) {
  const yearlyLabel = (
    <span className="rd-yearly-option">Yearly <span className="rd-yearly-discount">{yearlyDiscount}% off</span></span>
  );

  return <Segments label="Billing period" value={annual} onChange={onChange}
    options={[[false, 'Monthly'], [true, yearlyLabel]]} />;
}

function planCapacity(plan) {
  return plan.custom ? ['20+', '30+'] : [plan.max_bots, plan.max_members];
}

export function PlanReassurance() {
  return <ul className="rd-billing-reassurance" aria-label="Plan information">
    <li><CheckCircle2 aria-hidden /> Starter is free</li>
    <li><ShieldCheck aria-hidden /> Plan changes require confirmation</li>
  </ul>;
}

export function PlanComparison() {
  const rows = [
    ['Telegram bot connections', plan => planCapacity(plan)[0]],
    ['Team seats', plan => planCapacity(plan)[1]],
    ['Complaint volume', plan => plan.features.find(feature => /complaint/i.test(feature))],
    ['Workflow and support', plan => plan.features.filter(feature => !/complaint/i.test(feature)).join(' · ')],
  ];

  return <section className="rd-panel rd-plan-comparison" aria-labelledby="plan-comparison-heading">
    <div className="rd-panel-heading"><h2 id="plan-comparison-heading">Full plan comparison</h2></div>
    <div className="rd-plan-table-scroll" tabIndex={0} role="region" aria-label="Plan comparison table">
      <table>
        <thead><tr><th scope="col">Feature</th>{PLAN_CATALOG.map(plan => <th key={plan.id} scope="col">{plan.name}</th>)}</tr></thead>
        <tbody>{rows.map(([label, getValue]) => <tr key={label}>
          <th scope="row">{label}</th>
          {PLAN_CATALOG.map(plan => <td key={plan.id}>{getValue(plan) || 'Confirm with sales'}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}

export function PlanCards({ annual, currentId, renderAction }) {
  return <div className="rd-plans rd-billing-plans">{PLAN_CATALOG.map(plan => {
    const current = plan.id === currentId;
    const price = annual ? plan.price_annual_monthly : plan.price_monthly;
    const hasYearlyDiscount = plan.id === 'growth';
    const [bots, seats] = planCapacity(plan);
    const capacity = [`${bots} Telegram bot ${bots === 1 ? 'connection' : 'connections'}`, `${seats} team seats`];
    const features = plan.features.slice(0, 1);
    return <section className="rd-panel rd-plan" key={plan.id} data-current={current} data-featured={plan.id === 'growth'}>
      <div><h3>{plan.name}</h3><p className="rd-plan-description">{plan.description}</p></div>
      <div className="rd-plan-cost">
        <p className="rd-plan-price">
          <strong><PriceRoll value={plan.custom ? 'Custom' : formatMoney(price, '')} prefix={plan.custom ? '' : plan.currency} className="rd-plan-price-roll" /></strong>
          {!plan.custom && <span> / month</span>}
        </p>
        {hasYearlyDiscount ? (
          <div className="rd-yearly-details" data-visible={annual} aria-hidden={!annual}>
            <small className="rd-yearly-price-detail">
              <del aria-label={`Monthly price ${formatMoney(plan.price_monthly, plan.currency)}`}>{formatMoney(plan.price_monthly, plan.currency)}/mo</del>
              <span>{formatMoney(plan.price_annual_monthly * 12, plan.currency)} billed yearly</span>
            </small>
            <small className="rd-plan-yearly-savings">Save {formatMoney(yearlySavings, plan.currency)} per year</small>
          </div>
        ) : annual && price > 0 && <small>{formatMoney(price * 12, plan.currency)} billed yearly</small>}
      </div>
      <ul>{[...capacity, ...features].map(feature => <li key={feature}><Check aria-hidden />{feature}</li>)}</ul>
      <div className="rd-plan-action">{current ? <span>Current plan</span> : renderAction(plan)}</div>
    </section>;
  })}</div>;
}
