import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Card, CardContent, CircularProgress, Grid, Typography } from '@mui/material';
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup } from 'firebase/auth';
import { httpsCallable } from 'firebase/functions';
import { useNavigate } from 'react-router-dom';
import { auth, functions } from '../firebase';

export interface RentalCourier {
  id: string; name: string; surname: string; phone: string; city: string; balance: number;
  isBlocked: boolean; rentalEnabled: boolean; dailyAmount: number; debitTime: string; nextDebitAt: number;
}
export interface RentalOverview {
  activeCount: number; dailyRate: number; negativeBalanceCount: number;
  todayTotal: number; todayCount: number; monthTotal: number; today: string; readTime: string; couriers: RentalCourier[];
}
interface RentalContext {
  uid: string; account: string; data: RentalOverview | null; loading: boolean; error: string;
  refresh: () => Promise<void>; signIn: () => Promise<void>;
}
const Context = createContext<RentalContext | null>(null);
export const rentalMoney = (amount: number) => `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(amount)} сомони`;
export const rentalTimestamp = (time: number | string) => new Date(time).toLocaleString('ru-RU', { timeZone: 'Asia/Dushanbe' });
export const rentalName = (courier: Pick<RentalCourier, 'name' | 'surname'>) => `${courier.name} ${courier.surname || ''}`.trim() || 'Курьер';
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Не удалось загрузить аренду';

/** One verified session and one refresh loop shared by cached Dashboard/Rentals pages. */
export function RentalOverviewProvider({ children }: { children: React.ReactNode }) {
  const [uid, setUid] = useState(''), [account, setAccount] = useState('');
  const [data, setData] = useState<RentalOverview | null>(null);
  const [loading, setLoading] = useState(false), [error, setError] = useState('');
  const owner = useRef(''), generation = useRef(0), loaded = useRef(false);
  const refresh = useCallback(async () => {
    const currentUid = owner.current;
    if (!currentUid) return;
    const request = ++generation.current;
    setLoading(true);
    try {
      const result = await httpsCallable<unknown, RentalOverview>(functions, 'getAdminRentalOverview', { timeout: 125000 })({ includeCouriers: true });
      if (request !== generation.current || owner.current !== currentUid) return;
      loaded.current = true; setData(result.data); setError('');
    } catch (failure) {
      if (request !== generation.current || owner.current !== currentUid) return;
      const code = (failure as { code?: string })?.code || '';
      if (/permission-denied|unauthenticated/.test(code)) { loaded.current = false; setData(null); }
      setError(errorText(failure));
    } finally { if (request === generation.current) setLoading(false); }
  }, []);
  useEffect(() => {
    const stop = onAuthStateChanged(auth, user => {
      generation.current++; owner.current = user?.uid || ''; loaded.current = false;
      setUid(owner.current); setAccount(user?.email || user?.uid || ''); setData(null); setError(''); setLoading(false);
      if (user) void refresh();
    });
    const timer = window.setInterval(() => { if (loaded.current) void refresh(); }, 60000);
    return () => { generation.current++; owner.current = ''; stop(); window.clearInterval(timer); };
  }, [refresh]);
  const signIn = async () => {
    setError('');
    try { const provider = new GoogleAuthProvider(); provider.setCustomParameters({ prompt: 'select_account' }); await signInWithPopup(auth, provider); }
    catch (failure) { setError(errorText(failure)); }
  };
  return <Context.Provider value={{ uid, account, data, loading, error, refresh, signIn }}>{children}</Context.Provider>;
}
export function useRentalOverview() {
  const context = useContext(Context);
  if (!context) throw new Error('RentalOverviewProvider is required');
  return context;
}
export function RentalAccess() {
  const { account, data, loading, error, signIn, refresh } = useRentalOverview();
  return <Box>
    {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
    {!data && <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
      Для просмотра отчёта и управления арендой нужен подтверждённый аккаунт администратора, как в проверке заявок курьеров.
    </Typography>}
    {!data && <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
      {account && <Typography variant="body2">{account}</Typography>}
      <Button onClick={signIn} disabled={loading}>{account ? 'Сменить аккаунт' : 'Войти через Google'}</Button>
      {account && <Button onClick={() => { void refresh(); }} disabled={loading}>Повторить</Button>}
      {loading && <CircularProgress size={22} />}
    </Box>}
  </Box>;
}
export function RentalDashboardCard() {
  const { data, loading, refresh } = useRentalOverview();
  const navigate = useNavigate();
  return <Card sx={{ mt: 3 }}><CardContent>
    <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, alignItems: 'center', flexWrap: 'wrap', mb: 2 }}>
      <Typography variant="h6" sx={{ fontWeight: 700 }}>Аренда скутеров</Typography>
      <Box><Button onClick={() => { void refresh(); }} disabled={loading}>Обновить</Button>
        <Button variant="outlined" onClick={() => navigate('/rentals')}>Отчёт и настройки</Button></Box>
    </Box>
    <RentalAccess />
    {data && <>
      <Grid container spacing={2}>
        {[
          ['Активных аренд', String(data.activeCount)], ['Дневные ставки, всего', rentalMoney(data.dailyRate)],
          ['Списано сегодня', rentalMoney(data.todayTotal)], ['Списано с начала месяца', rentalMoney(data.monthTotal)],
        ].map(([label, value]) => <Grid item xs={12} sm={6} md={3} key={label}>
          <Typography variant="body2" color="text.secondary">{label}</Typography>
          <Typography variant="h5" sx={{ fontWeight: 700, mt: 0.5 }}>{value}</Typography>
        </Grid>)}
      </Grid>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
        Время Душанбе · День: {data.today.split('-').reverse().join('.')} · Списаний за день: {data.todayCount} · Арендаторов с отрицательным балансом: {data.negativeBalanceCount}
      </Typography>
      <Typography variant="caption" color="text.secondary">Обновлено: {rentalTimestamp(data.readTime)}</Typography>
    </>}
  </CardContent></Card>;
}
