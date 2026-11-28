import { shortWallet } from './tgLinks.js';

export function formatDealLabel(deal, dealId, title) {
  if (typeof title === 'string' && title.trim()) return title.trim();
  if (typeof dealId === 'string' && dealId.trim()) return dealId.trim();
  return shortWallet(deal);
}

export function getDealButton(event, frontendUrl = 'http://localhost:5173') {
  const { deal, dealId } = event || {};
  if (dealId) {
    const cleanUrl = String(frontendUrl || 'http://localhost:5173').replace(/\/+$/, '');
    return { text: 'Open deal', url: `${cleanUrl}/deal/${dealId}` };
  }
  return {
    text: 'View on Explorer',
    url: `https://explorer.solana.com/address/${deal}?cluster=devnet`
  };
}

export function isKeyEvent(role, type) {
  if (role === 'contractor' && type === 'ContractorAddedToDeal') return true;
  if (role === 'customer' && type === 'DealAcceptedByContractor') return true;
  const commonKeyEvents = new Set([
    'TaskDeposited',
    'TaskFinished',
    'TaskCompleted',
    'TaskReleasedAfterReview',
    'DisputeOpened',
    'DisputeResolved',
    'TaskRefunded'
  ]);
  return commonKeyEvents.has(type);
}

export function getDealMessage(role, event, dealLabel) {
  const { type, taskIndex, amount, customerWin } = event || {};
  const n = (taskIndex !== undefined && taskIndex !== null) ? (taskIndex + 1) : 1;
  const amt = (amount !== undefined && amount !== null) ? `${amount} USDC` : null;

  if (role === 'customer') {
    switch (type) {
      case 'ContractorAddedToDeal':
        return `You chose a contractor for ${dealLabel}. Waiting for them to accept.`;
      case 'DealAcceptedByContractor':
        return `The contractor accepted ${dealLabel}.`;
      case 'TaskCreated':
        return `Task #${n} was added to ${dealLabel}.`;
      case 'TaskDeposited':
        return amt ? `Task #${n} funded: ${amt} is locked in escrow.` : `Task #${n} funded: funds are locked in escrow.`;
      case 'TaskAcceptedByContractor':
        return `The contractor started task #${n}.`;
      case 'TaskFinished':
        return `Task #${n} was submitted. Please review it.`;
      case 'TaskCompleted':
        return `You approved task #${n}. Payment released.`;
      case 'TaskReleasedAfterReview':
        return `Review time for task #${n} ended — payment was released automatically.`;
      case 'DisputeOpened':
        return `You opened a dispute on task #${n}. The arbiter will review it.`;
      case 'DisputeResolved':
        return customerWin
          ? `Dispute on task #${n} resolved in your favour.`
          : `Dispute on task #${n} resolved in the contractor's favour.`;
      case 'TaskRefunded':
        return amt ? `Task #${n} refunded: ${amt} returned to you.` : `Task #${n} refunded: funds returned to you.`;
      case 'TaskCanceled':
        return `Task #${n} was cancelled.`;
      case 'DealClosed':
        return `${dealLabel} is closed.`;
      default:
        return null;
    }
  }

  if (role === 'contractor') {
    switch (type) {
      case 'ContractorAddedToDeal':
        return `You were chosen for ${dealLabel}. Open the deal to accept.`;
      case 'DealAcceptedByContractor':
        return null;
      case 'TaskCreated':
        return `Task #${n} was added to ${dealLabel}.`;
      case 'TaskDeposited':
        return amt ? `Task #${n} is funded: ${amt} locked. You can start.` : `Task #${n} is funded: funds locked. You can start.`;
      case 'TaskAcceptedByContractor':
        return null;
      case 'TaskFinished':
        return `You submitted task #${n}. Waiting for review.`;
      case 'TaskCompleted':
        return amt
          ? `Task #${n} approved — ${amt} minus fee is on its way to your wallet.`
          : `Task #${n} approved — payment minus fee is on its way to your wallet.`;
      case 'TaskReleasedAfterReview':
        return `Task #${n} was paid automatically after the review period.`;
      case 'DisputeOpened':
        return `The customer opened a dispute on task #${n}. The arbiter will review it.`;
      case 'DisputeResolved':
        return customerWin
          ? `Dispute on task #${n} resolved in the customer's favour.`
          : `Dispute on task #${n} resolved in your favour.`;
      case 'TaskRefunded':
        return `Task #${n} was refunded to the customer after the deadline.`;
      case 'TaskCanceled':
        return `Task #${n} was cancelled.`;
      case 'DealClosed':
        return `${dealLabel} is closed.`;
      default:
        return null;
    }
  }

  return null;
}
