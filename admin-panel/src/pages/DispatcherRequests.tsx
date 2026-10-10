import React, { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { httpsCallable } from 'firebase/functions';
import { useNavigate } from 'react-router-dom';
import { functions } from '../firebase';
import { DispatcherRequest, useCrm } from '../components/Crm';

export default function DispatcherRequests({adminId}: {adminId: string}) {
  const crm = useCrm(), navigate = useNavigate();
  const [resolved, setResolved] = useState<DispatcherRequest[]>([]), [showResolved, setShowResolved] = useState(false);
  const [target, setTarget] = useState<DispatcherRequest | null>(null), [reply, setReply] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const loadResolved = async () => {try {const result = await httpsCallable(functions, 'getDispatcherRequests')({adminId, status: 'RESOLVED'}); setResolved((result.data as {requests: DispatcherRequest[]}).requests);} catch (e: any) {setError(e.message);}};
  useEffect(() => { if (showResolved) void loadResolved(); }, [showResolved, adminId]);
  const rows = showResolved ? resolved : crm.requests;
  return <Box><Stack direction="row" justifyContent="space-between" alignItems="center" sx={{mb: 2}}><Typography variant="h5" fontWeight={700}>Обращения курьеров</Typography><Button onClick={() => {void crm.refresh(); if (showResolved) void loadResolved();}}>Обновить</Button></Stack>
    <Stack direction="row" gap={1} sx={{mb: 2}}><Button variant={!showResolved ? 'contained' : 'outlined'} onClick={() => setShowResolved(false)}>Открытые ({crm.requests.length})</Button><Button variant={showResolved ? 'contained' : 'outlined'} onClick={() => setShowResolved(true)}>Решённые</Button></Stack>
    {(error || crm.error) && <Alert severity="error">{error || crm.error}</Alert>}
    {!rows.length && !crm.loading && <Typography color="text.secondary">Обращений нет</Typography>}
    {rows.map(row => <Box key={row.id} sx={{py: 2, borderBottom: '1px solid', borderColor: 'divider'}}>
      <Stack direction="row" gap={1} alignItems="center"><Typography fontWeight={700}>{row.courierName}</Typography><Chip size="small" label={row.status === 'OPEN' ? 'Открыто' : 'Решено'} /><Typography variant="body2" color="text.secondary">{new Date(row.createdAt).toLocaleString('ru-RU')}</Typography></Stack>
      <Typography variant="body2">Курьер: {row.courierPhone || '—'} · Клиент: {row.clientPhone || '—'}</Typography>
      <Typography variant="body2" color="text.secondary">Заказ {row.deliveryId} · {row.pickupAddress || '—'} → {row.destinationAddress || '—'}</Typography>
      <Typography sx={{my: 1, whiteSpace: 'pre-wrap'}}>{row.message}</Typography>
      {row.reply && <Typography sx={{whiteSpace: 'pre-wrap'}}>Ответ: {row.reply}</Typography>}
      <Stack direction="row" gap={1}><Button onClick={() => navigate(`/deliveries?deliveryId=${encodeURIComponent(row.deliveryId)}`)}>Открыть заказ</Button>
        {row.status === 'OPEN' && <Button variant="contained" onClick={() => {setTarget(row); setReply(''); setError('');}}>Ответить и закрыть</Button>}</Stack>
    </Box>)}
    <Dialog open={!!target} onClose={() => !busy && setTarget(null)} maxWidth="sm" fullWidth><DialogTitle>Ответ курьеру</DialogTitle><DialogContent><Typography sx={{mb: 2, whiteSpace: 'pre-wrap'}}>{target?.message}</Typography><TextField autoFocus fullWidth multiline minRows={3} label="Ответ диспетчера" value={reply} onChange={e => setReply(e.target.value)} inputProps={{maxLength: 2000}} />{error && <Alert severity="error" sx={{mt: 1}}>{error}</Alert>}</DialogContent><DialogActions><Button disabled={busy} onClick={() => setTarget(null)}>Отмена</Button><Button variant="contained" disabled={busy || !reply.trim()} onClick={async () => {if (!target) return; setBusy(true); try {await crm.resolveRequest(target.id, reply); setTarget(null); await crm.refresh();} catch (e: any) {setError(e.message);} finally {setBusy(false);}}}>{busy ? 'Отправка…' : 'Отправить и закрыть'}</Button></DialogActions></Dialog>
  </Box>;
}
