import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CustomerPriceBook } from '@/components/customer-price-book';
import { PricingWorkspace } from '@/components/pricing-workspace';
import { PricingOptions } from '@/components/pricing-options';
import { HydratedNewOrderPanel, OrderWorkspace } from '@/components/order-workspace';
import { ProductRequest, ProductRequestInbox } from '@/components/product-request';
import { ProcurementRequirements } from '@/components/procurement-requirements';
import { StockFlowFrame } from '@/components/stockflow-frame';
import { StaffSignIn, StaffAccountSwitch } from '@/components/staff-sign-in';
import { StaffPasswordReset } from '@/components/staff-password-reset';
import { UserManagement } from '@/components/user-management';
import { InstrumentEconomicsWorkspace } from '@/components/instrument-economics-workspace';
import { ServiceWorkspace } from '@/components/service-workspace';
import { AccountsWorkspace } from '@/components/accounts-workspace';
import { GrowthPage } from '@/components/growth-page';
import type { PricingLineResolution } from '@/lib/pricing-types';
import type { OrderBootstrap } from '@/lib/order-types';
import { normalizeStockFlowRoles } from '@/lib/user-types';
import '@/app/globals.css';

// Test harness only: specs see the frame in its normal state, without the first-run role guide,
// unless the URL asks for it with roleGuide=show (tests/pricing-browser/role-guide.spec.ts).
if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('roleGuide') !== 'show') {
  const getItem = Storage.prototype.getItem;
  Storage.prototype.getItem = function (key: string) { return key.startsWith('stockflow.roleGuide.dismissed.v1:') ? '1' : getItem.call(this, key); };
}

const row = {
  fixed: false, lastRate: 420, historicCost: 300, currentCost: 310, costChange: 10,
  continuityPrice: 430, targetMarginPrice: 445, recommendedPrice: 445,
  recommendationReason: 'Target-margin price exceeds continuity and improves gross profit.',
  continuityGP: 120, continuityMargin: 27.91, recommendedGP: 135, recommendedMargin: 30.34,
  differenceToCustomer: 25, additionalGP: 15,
} as PricingLineResolution;
function OrderRecoveryFixture({ data }: { data: OrderBootstrap }) {
  const [result, setResult] = useState('');
  const [revision, setRevision] = useState(0);
  return result ? <output>Accepted {result}</output> : <><button onClick={() => setRevision(current => current + 1)}>Refresh fixture props {revision}</button><HydratedNewOrderPanel data={data} templateOrder={null} onClose={() => setResult('discarded')} onCreated={number => setResult(number)} onViewCustomer={() => undefined} /></>;
}
function Fixture() {
  const [entry, setEntry] = useState({ rate: new URLSearchParams(location.search).has('noHistory') ? '' : '445', reason: '' });
  const parameters = new URLSearchParams(location.search);
  if (parameters.get('view') === 'staff-signin') return <StaffSignIn />;
  if (parameters.get('view') === 'staff-signin-resume') return <StaffSignIn resume />;
  if (parameters.get('view') === 'staff-signin-choice') return <StaffSignIn chatGPTSignInUrl="https://stockflow.chatgpt.site/signin-with-chatgpt?return_to=%2F" />;
  if (parameters.get('view') === 'staff-reset') return <React.StrictMode><StaffPasswordReset /></React.StrictMode>;
  if (parameters.get('view') === 'staff-switch') return <StaffAccountSwitch />;
  if (parameters.get('view') === 'staff-users') return <UserManagement staffAuth emailActionsEnabled />;
  if (parameters.get('view') === 'staff-users-disabled') return <UserManagement staffAuth />;
  if (parameters.get('view') === 'instrument-economics') return <InstrumentEconomicsWorkspace />;
  if (parameters.get('view') === 'service') return <main className="h-dvh overflow-hidden"><ServiceWorkspace /></main>;
  if (parameters.get('view') === 'growth') return <main className="h-dvh overflow-hidden"><GrowthPage onOpenCustomer={() => undefined} onPlanVisit={() => undefined} onLinkLedger={() => undefined} onOpenEconomics={() => undefined} onOpenBrandSetup={() => undefined} onOpenMyActions={() => undefined} /></main>;
if (parameters.get('view') === 'accounts') {
    const initialView = parameters.get('initialView');
    const customerId = parameters.get('customerId');
    return <main className="h-dvh overflow-auto"><AccountsWorkspace initialView={initialView === 'my-actions' || initialView === 'wallet' || initialView === 'map' || initialView === 'prospects' || initialView === 'instruments' ? initialView : undefined} initialCustomerId={customerId || undefined} /></main>;
  }
  if (parameters.get('view') === 'frame') return <StockFlowFrame actorEmail="staff@example.test" actorRole={parameters.get('role') || 'sales'} actorRoles={parameters.has('roles') ? normalizeStockFlowRoles(parameters.get('roles')?.split(',')) ?? [] : undefined} />;
  if (parameters.get('view') === 'staff-frame') return <StockFlowFrame actorEmail="staff@example.test" actorRole="administrator" staffAuth />;
  if (parameters.get('view') === 'product-requests') return <ProductRequestInbox />;
  if (parameters.get('view') === 'product-request-recovery') return <ProductRequest actorEmail={parameters.get('actor') || 'sales@example.test'} productName="Missing reagent" visible />;
  if (parameters.get('view') === 'requirements') return <ProcurementRequirements />;
  const data: OrderBootstrap = {
      actor: { email: parameters.get('actor') || 'order-desk@example.test', role: 'sales' },
      snapshot: { company: 'TEST', fetchedAt: new Date().toISOString(), catalog: [
        { tallyKey: 'GLUCOSE-A', item: 'Glucose A', group: 'Diasys', baseUnit: 'Nos', closing: 10, active: true },
        { tallyKey: 'GLUCOSE-B', item: 'Glucose B', group: 'Diasys', baseUnit: 'Nos', closing: 12, active: true },
        { tallyKey: 'CRP', item: 'CRP', group: 'Sysmex', baseUnit: 'Nos', closing: 8, active: true },
        { tallyKey: 'HBA1C', item: 'HbA1c', group: 'Sysmex', baseUnit: 'Nos', closing: 8, active: true },
        { tallyKey: 'CLEANER', item: 'Cleaner', group: 'Sysmex', baseUnit: 'Nos', closing: 8, active: true },
      ] },
      customers: [
        { id: '11111111-1111-4111-8111-111111111111', name: 'Test Alpha Laboratory', phone: null, city: null, tallyKey: 'ALPHA' },
        { id: '22222222-2222-4222-8222-222222222222', name: 'Test Beta Laboratory', phone: null, city: null, tallyKey: 'BETA' },
      ],
      orders: [], operations: {},
  };
  if (parameters.get('view') === 'order-recovery') return <OrderRecoveryFixture data={data} />;
  if (parameters.get('view') === 'orders-workspace') return <OrderWorkspace actorEmail={data.actor.email} />;
  if (parameters.get('view') === 'order-entry') {
    return <HydratedNewOrderPanel data={data} templateOrder={null} onClose={() => undefined} onCreated={() => undefined} onViewCustomer={() => undefined} />;
  }
  if (parameters.get('view') === 'workspace') return <PricingWorkspace actorEmail="fixture@example.test" actorRole={parameters.get('role') || 'management'}/>;
  return <main className="mx-auto max-w-5xl p-4"><h1>Pricing test fixture</h1>{parameters.get('view') === 'order'
    ? <PricingOptions line={{ ...row, fixed: parameters.has('fixed'), ...(parameters.has('noHistory') ? { lastRate: null, historicCost: null, continuityPrice: null, recommendedPrice: null, proposedRate: null, targetMarginPrice: null } : {}) }} entry={entry} onChange={setEntry}/>
    : <CustomerPriceBook actorEmail="fixture@example.test" actorRole={parameters.get('role') || 'management'}/>}</main>;
}
// The isolated fixture omits RootLayout's next/font loader; keep its sans fallback.
document.documentElement.style.setProperty('--font-geist-sans', 'Arial, Helvetica, sans-serif');
createRoot(document.getElementById('root')!).render(<Fixture/>);
