import React, { createContext, useContext, useEffect, useState } from 'react';
import { Alert, Card, CardContent, Typography } from '@mui/material';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import { dushanbeDayStart } from '../utils/statisticsPeriod';

export interface PaymentPeriod { startDate: number; endDate?: number }
interface Payment { amountCents: number; paidAt: number }
interface PaymentState { payments: Payment[]; loading: boolean; error: string; fromCache: boolean }
const Context = createContext<(PaymentState & { todayStart: number }) | null>(null);
const money = (cents: number) => `${(cents / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} сомони`;

/** One live ledger subscription for the cached Dashboard and Statistics pages. */
export function CourierPaymentsProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<PaymentState>({ payments: [], loading: true, error: '', fromCache: false });
  const [todayStart, setTodayStart] = useState(() => dushanbeDayStart());
  useEffect(() => {
    const timer = window.setInterval(() => setTodayStart(dushanbeDayStart()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    // A single equality filter needs no new composite index. Never limit the total
    // to the Commission page's current page of transactions.
    const paid = query(collection(db, 'transactions'), where('paymentStatus', '==', 'PAID'));
    return onSnapshot(paid, { includeMetadataChanges: true }, snapshot => {
      const payments: Payment[] = [];
      snapshot.forEach(doc => {
        const data = doc.data();
        if (data.type !== 'TOP_UP' || data.paymentStatus !== 'PAID') return;
        if (typeof data.amount !== 'number' || !Number.isFinite(data.amount) || data.amount <= 0) return;
        // Old explicitly paid top-ups may predate paidAt. Unmarked rows are
        // deliberately excluded; a missing status is not proof of payment.
        const paidAt = data.paidAt ?? data.paymentStatusUpdatedAt ?? data.createdAt;
        payments.push({ amountCents: Math.round(data.amount * 100), paidAt });
      });
      setState({ payments, loading: false, error: '', fromCache: snapshot.metadata.fromCache });
    }, () => {
      setState({ payments: [], loading: false, error: 'Не удалось загрузить оплаты курьеров. Обновите страницу.', fromCache: false });
    });
  }, []);
  return <Context.Provider value={{ ...state, todayStart }}>{children}</Context.Provider>;
}

export function CourierPaymentsSummary({ period }: { period?: PaymentPeriod | null }) {
  const state = useContext(Context);
  if (!state) throw new Error('CourierPaymentsProvider is required');
  const range = period ?? { startDate: state.todayStart, endDate: state.todayStart + 86400000 - 1 };
  const periodTotal = state.payments.reduce((sum, payment) => (
    payment.paidAt >= range.startDate && (range.endDate === undefined || payment.paidAt <= range.endDate)
      ? sum + payment.amountCents : sum
  ), 0);
  return <Card sx={{ my: 3 }}><CardContent>
    <Typography variant="h6" sx={{ fontWeight: 700, mb: 2 }}>Оплачено курьерами</Typography>
    {state.error ? <Alert severity="error">{state.error}</Alert> : <>
        <Typography variant="body2" color="text.secondary">{period ? 'За выбранный период' : 'За сегодня'}</Typography>
        <Typography variant="h4" sx={{ fontWeight: 700, color: 'success.main' }}>
          {state.loading ? '...' : money(periodTotal)}
        </Typography>
    </>}
    <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
      Пополнения баланса со статусом «Оплачено». По дате оплаты · Время Душанбе.
    </Typography>
    {!state.error && state.fromCache && <Typography variant="caption" color="text.secondary">
      Данные из локального кеша. Итог уточнится после подключения к серверу.
    </Typography>}
  </CardContent></Card>;
}
