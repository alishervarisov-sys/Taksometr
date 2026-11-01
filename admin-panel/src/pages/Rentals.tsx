import React, { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Card, CardContent, Chip, CircularProgress, Grid, MenuItem, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';
import CourierRentalDialog from '../components/CourierRentalDialog';
import { RentalAccess, RentalCourier, rentalMoney, rentalName, rentalTimestamp, useRentalOverview } from '../components/RentalOverview';

export interface RentalReportRow {
  id: string; courierId: string; courierName: string; amount: number; balanceAfter: number | null;
  rentalDate: string; createdAt: number; scheduledAt: number | null;
}
interface Filter { startDay: string; endDay: string; courierId: string }
interface Report extends Filter { rows: RentalReportRow[]; count: number; total: number; nextCursor: string | null; readTime: string }
export const dushanbeDay = (time = Date.now()) => new Date(time + 5 * 3600000).toISOString().slice(0, 10);
const dayLabel = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split('-').reverse().join('.') : '—';
export default function Rentals() {
  const { uid, data, loading: overviewLoading, refresh } = useRentalOverview();
  const today = dushanbeDay();
  const [startDay, setStart] = useState(today.slice(0, 7) + '-01'), [endDay, setEnd] = useState(today);
  const [courierId, setCourier] = useState(''), [period, setPeriod] = useState('month');
  const [report, setReport] = useState<Report | null>(null), [error, setError] = useState('');
  const [loading, setLoading] = useState(false), [editing, setEditing] = useState<RentalCourier | null>(null);
  const requestId = useRef(0), owner = useRef(uid);
  owner.current = uid;
  const selected = data?.couriers.find(courier => courier.id === courierId);
  const draft: Filter = { startDay, endDay, courierId };
  const changed = !!report && (startDay !== report.startDay || endDay !== report.endDay || courierId !== report.courierId);
  const load = async (more = false) => {
    if (!data || !uid || (more && !report?.nextCursor)) return;
    const filters = more && report ? { startDay: report.startDay, endDay: report.endDay, courierId: report.courierId } : draft;
    const from = Date.parse(filters.startDay + 'T00:00:00+05:00'), to = Date.parse(filters.endDay + 'T00:00:00+05:00');
    if (!Number.isFinite(from) || !Number.isFinite(to) || from > to || to - from >= 366 * 86400000) {
      setError('Выберите корректный период не длиннее 366 дней'); return;
    }
    const request = ++requestId.current, account = uid;
    setLoading(true); setError(''); if (!more) setReport(null);
    try {
      const result = await httpsCallable<unknown, Report>(functions, 'getAdminRentalReport', { timeout: 125000 })({ ...filters,
        ...(more && report ? { afterId: report.nextCursor, readTime: report.readTime } : {}) });
      if (request !== requestId.current || owner.current !== account) return;
      setReport(previous => ({ ...result.data, rows: more && previous ? [...previous.rows, ...result.data.rows] : result.data.rows }));
    } catch (failure) {
      if (request === requestId.current && owner.current === account) setError(failure instanceof Error ? failure.message : 'Не удалось загрузить отчёт');
    } finally { if (request === requestId.current) setLoading(false); }
  };
  useEffect(() => {
    requestId.current++; setReport(null); setError(''); setEditing(null); setLoading(false);
    if (data && uid) void load();
    return () => { requestId.current++; };
  }, [uid, !!data]);
  const choosePeriod = (value: string) => {
    setPeriod(value); const day = dushanbeDay(); setEnd(day);
    if (value === 'today') setStart(day);
    if (value === 'week') setStart(dushanbeDay(Date.parse(day + 'T00:00:00+05:00') - 6 * 86400000));
    if (value === 'month') setStart(day.slice(0, 7) + '-01');
    if (value === 'year') setStart(day.slice(0, 4) + '-01-01');
  };
  return <Box>
    <Typography variant="h4" sx={{ fontWeight: 700, mb: 1 }}>Аренда скутеров</Typography>
    <Typography color="text.secondary" sx={{ mb: 3 }}>Отчёт по списаниям с баланса курьеров · Время Душанбе</Typography>
    <RentalAccess />
    {data && <>
      <Card sx={{ mb: 3 }}><CardContent>
        <Grid container spacing={2} alignItems="center">
          <Grid item xs={12} sm={6} md={3}><TextField select fullWidth label="Период" value={period} onChange={event => choosePeriod(event.target.value)}>
            {[['today', 'Сегодня'], ['week', 'Последние 7 дней'], ['month', 'Текущий месяц'], ['year', 'С начала года'], ['custom', 'Свой период']].map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
          </TextField></Grid>
          <Grid item xs={12} sm={6} md={3}><TextField type="date" label="С даты" fullWidth value={startDay} InputLabelProps={{ shrink: true }}
            onChange={event => { setStart(event.target.value); setPeriod('custom'); }} /></Grid>
          <Grid item xs={12} sm={6} md={3}><TextField type="date" label="По дату" fullWidth value={endDay} InputLabelProps={{ shrink: true }}
            onChange={event => { setEnd(event.target.value); setPeriod('custom'); }} /></Grid>
          <Grid item xs={12} sm={6} md={3}><Button fullWidth variant="contained" onClick={() => { void load(); }} disabled={loading}>Показать</Button></Grid>
          <Grid item xs={12} md={8}><TextField select fullWidth label="Курьер" value={courierId} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} onChange={event => setCourier(event.target.value)}>
            <MenuItem value="">Все курьеры</MenuItem>
            {data.couriers.map(courier => <MenuItem key={courier.id} value={courier.id}>{rentalName(courier)}{courier.phone ? ` · ${courier.phone}` : ''}</MenuItem>)}
          </TextField></Grid>
          <Grid item xs={12} md={4}><Button variant="outlined" fullWidth disabled={!selected} onClick={() => selected && setEditing(selected)}>Настроить аренду</Button></Grid>
        </Grid>
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', mt: 2 }}>
          {selected ? <>
            <Chip label={selected.rentalEnabled ? 'Аренда включена' : 'Аренда выключена'} color={selected.rentalEnabled ? 'success' : 'default'} />
            {selected.rentalEnabled && <Typography>{rentalMoney(selected.dailyAmount)} в день · {selected.debitTime} (Душанбе)</Typography>}
          </> : <Typography>Активных аренд: {data.activeCount} · Дневные ставки, всего: {rentalMoney(data.dailyRate)}</Typography>}
          <Button size="small" disabled={overviewLoading} onClick={() => { void refresh(); }}>Обновить настройки</Button>
        </Box>
        {!selected && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Выберите курьера, чтобы включить аренду или изменить сумму и время списания.</Typography>}
      </CardContent></Card>
      {changed && <Alert severity="info" sx={{ mb: 2 }}>Фильтры изменены. Нажмите «Показать», чтобы применить их к отчёту.</Alert>}
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {report && <Card><CardContent>
        <Typography variant="h6" sx={{ fontWeight: 700 }}>Списано за период: {rentalMoney(report.total)}</Typography>
        <Typography color="text.secondary">{dayLabel(report.startDay)} — {dayLabel(report.endDay)} · Списаний: {report.count}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Период определяется по времени списания. День аренды указан отдельно, в том числе при списании за пропущенные дни.</Typography>
        <TableContainer><Table size="small"><TableHead><TableRow>
          {['Время списания (Душанбе)', 'Курьер', 'День аренды', 'Списано', 'Баланс после'].map(label => <TableCell key={label}>{label}</TableCell>)}
        </TableRow></TableHead><TableBody>
          {report.rows.map(row => <TableRow key={row.id}>
            <TableCell>{rentalTimestamp(row.createdAt)}</TableCell><TableCell>{row.courierName || row.courierId}</TableCell>
            <TableCell>{dayLabel(row.rentalDate)}</TableCell><TableCell>{rentalMoney(row.amount)}</TableCell>
            <TableCell>{row.balanceAfter === null ? '—' : rentalMoney(row.balanceAfter)}</TableCell>
          </TableRow>)}
          {!report.rows.length && <TableRow><TableCell colSpan={5}><Typography sx={{ py: 2 }}>За выбранный период списаний аренды нет</Typography></TableCell></TableRow>}
        </TableBody></Table></TableContainer>
        <Box sx={{ mt: 2, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <Typography variant="body2" color="text.secondary">Показано {report.rows.length} из {report.count} · Сформировано: {rentalTimestamp(report.readTime)}</Typography>
          {report.nextCursor && <Button disabled={loading || changed} onClick={() => { void load(true); }}>Загрузить ещё</Button>}
        </Box>
      </CardContent></Card>}
      {loading && <Box sx={{ py: 3 }}><CircularProgress size={28} /></Box>}
      {editing && <CourierRentalDialog courier={editing} onClose={() => setEditing(null)} onSaved={() => { void refresh(); void load(); }} />}
    </>}
  </Box>;
}
