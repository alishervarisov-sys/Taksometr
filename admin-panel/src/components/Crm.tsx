import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Alert, Autocomplete, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';

export const markColors = [
  { value: '', label: 'Без отметки', hex: '' }, { value: 'red', label: 'Красный', hex: '#D32F2F' },
  { value: 'orange', label: 'Оранжевый', hex: '#EF6C00' }, { value: 'yellow', label: 'Жёлтый', hex: '#C69B00' },
  { value: 'green', label: 'Зелёный', hex: '#2E7D32' }, { value: 'blue', label: 'Синий', hex: '#1976D2' },
  { value: 'purple', label: 'Фиолетовый', hex: '#7B1FA2' },
];
export function phoneKey(phone: string) { const digits = phone.replace(/\D/g, ''); return digits.length === 9 ? '992' + digits : digits; }
export function markStyle(color?: string) {
  const hex = markColors.find(item => item.value === color)?.hex;
  return hex ? { bgcolor: `${hex}12`, '&:hover': { bgcolor: `${hex}22` }, '& > td:first-of-type': { borderLeft: `4px solid ${hex}` } } : {};
}
export type ClientProfile = { id: string; phone: string; name: string; color: string; notes: string; tags: string[]; addresses: string[]; terms: string; revision: number };
export type OrderAnnotation = { id: string; kind: 'delivery' | 'taxi'; orderId: string; color: string; notes: string; revision: number };
export type DispatcherRequest = { id: string; courierName: string; courierPhone: string; deliveryId: string; clientPhone: string; pickupAddress: string; destinationAddress: string; message: string; status: string; reply: string; createdAt: number };
const CrmContext = createContext({ adminId: '', profiles: {} as Record<string, ClientProfile>, orders: {} as Record<string, OrderAnnotation>,
  requests: [] as DispatcherRequest[], loading: true, error: '', refresh: async () => {},
  saveClient: async (_profile: Partial<ClientProfile>) => {}, saveOrder: async (_order: Partial<OrderAnnotation>) => {},
  resolveRequest: async (_requestId: string, _reply: string) => {} });
export const useCrm = () => useContext(CrmContext);

export function CrmProvider({ adminId, children }: { adminId: string; children: React.ReactNode }) {
  const [profiles, setProfiles] = useState<Record<string, ClientProfile>>({});
  const [orders, setOrders] = useState<Record<string, OrderAnnotation>>({});
  const [requests, setRequests] = useState<DispatcherRequest[]>([]);
  const [loading, setLoading] = useState(true), [error, setError] = useState('');
  const busy = useRef(false), generation = useRef(0), requestGeneration = useRef(0);
  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    const currentGeneration = generation.current;
    const currentRequestGeneration = requestGeneration.current;
    async function read<T extends {id: string}>(kind: string) {
      const result: Record<string, T> = {};
      let after: string | null = null;
      do {
        const response = (await httpsCallable(functions, 'getAdminCrmData')({ adminId, kind, after })).data as {rows: T[]; next: string | null};
        response.rows.forEach(row => { result[row.id] = row; });
        after = response.next;
      } while (after);
      return result;
    }
    try {
      const [clients, annotations, inbox] = await Promise.all([read<ClientProfile>('clients'), read<OrderAnnotation>('orders'),
        httpsCallable(functions, 'getDispatcherRequests')({adminId, status: 'OPEN'})]);
      // A save made while a refresh was running must not be replaced by an old snapshot.
      if (currentGeneration === generation.current) { setProfiles(clients); setOrders(annotations); }
      if (currentRequestGeneration === requestGeneration.current) setRequests((inbox.data as {requests: DispatcherRequest[]}).requests);
      setError('');
    } catch (e: any) { setError(e.message || 'Не удалось загрузить заметки и обращения'); }
    finally { setLoading(false); busy.current = false; }
  }, [adminId]);
  useEffect(() => { void refresh(); const interval = window.setInterval(() => { if (!document.hidden) void refresh(); }, 30000); return () => window.clearInterval(interval); }, [refresh]);
  const saveClient = async (profile: Partial<ClientProfile>) => {
    const result = (await httpsCallable(functions, 'saveClientProfile')({ ...profile, adminId })).data as ClientProfile;
    generation.current++; setProfiles(previous => ({...previous, [result.id]: result}));
  };
  const saveOrder = async (order: Partial<OrderAnnotation>) => {
    const result = (await httpsCallable(functions, 'saveOrderAnnotation')({ ...order, adminId })).data as OrderAnnotation;
    generation.current++; setOrders(previous => ({...previous, [result.id]: result}));
  };
  const resolveRequest = async (requestId: string, reply: string) => {
    await httpsCallable(functions, 'resolveDispatcherRequest')({adminId, requestId, reply});
    requestGeneration.current++;
    setRequests(previous => previous.filter(request => request.id !== requestId));
  };
  return <CrmContext.Provider value={{adminId, profiles, orders, requests, loading, error, refresh, saveClient, saveOrder, resolveRequest}}>{children}</CrmContext.Provider>;
}

export function ColorField({ value, onChange }: {value: string; onChange: (value: string) => void}) {
  return <TextField select label="Цветовая отметка" value={value} onChange={event => onChange(event.target.value)} fullWidth size="small">
    {markColors.map(item => <MenuItem key={item.value} value={item.value}><Box component="span" sx={{display: 'inline-block', width: 12, height: 12, borderRadius: '50%', bgcolor: item.hex || '#ddd', mr: 1}} />{item.label}</MenuItem>)}
  </TextField>;
}
export function ClientMarks({ phone }: {phone: string}) {
  const profile = useCrm().profiles[phoneKey(phone)];
  if (!profile) return null;
  return <Stack direction="row" gap={0.5} flexWrap="wrap" sx={{mt: 0.5}}>
    {profile.tags.map(tag => <Chip key={tag} label={tag} size="small" />)}
    {profile.notes && <Typography variant="caption" sx={{whiteSpace: 'pre-wrap', maxWidth: 260}}>{profile.notes.slice(0, 120)}{profile.notes.length > 120 ? '…' : ''}</Typography>}
  </Stack>;
}
export function ClientProfileEditor({ phone }: {phone: string}) {
  const crm = useCrm(), stored = crm.profiles[phoneKey(phone)];
  const [editing, setEditing] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [draft, setDraft] = useState({name: '', color: '', notes: '', tags: [] as string[], addresses: '', terms: '', revision: 0});
  const begin = () => { setDraft({name: stored?.name || '', color: stored?.color || '', notes: stored?.notes || '', tags: stored?.tags || [], addresses: (stored?.addresses || []).join('\n'), terms: stored?.terms || '', revision: stored?.revision || 0}); setError(''); setEditing(true); };
  const save = async () => {
    setBusy(true); setError('');
    try { await crm.saveClient({...draft, phone, addresses: draft.addresses.split('\n').map(value => value.trim()).filter(Boolean)}); setEditing(false); }
    catch (e: any) { setError(e.message || 'Не удалось сохранить'); }
    finally { setBusy(false); }
  };
  return <Box sx={{mb: 2}}>
    <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{mb: 1}}><Typography fontWeight={700}>Карточка клиента</Typography>
      {!editing && <Button onClick={begin} disabled={crm.loading || !!crm.error}>Редактировать</Button>}</Stack>
    {crm.loading && <Typography color="text.secondary">Загрузка карточки…</Typography>}
    {crm.error && <Alert severity="error" action={<Button onClick={() => void crm.refresh()}>Обновить</Button>}>{crm.error}</Alert>}
    {editing ? <Stack spacing={2}>
      <TextField label="Имя клиента" value={draft.name} onChange={e => setDraft({...draft, name: e.target.value})} inputProps={{maxLength: 120}} size="small" />
      <ColorField value={draft.color} onChange={color => setDraft({...draft, color})} />
      <Autocomplete multiple freeSolo options={['Постоянный', 'VIP', 'Магазин', 'Требует внимания']} value={draft.tags} onChange={(_, tags) => setDraft({...draft, tags})} renderInput={params => <TextField {...params} label="Теги" helperText="До 12 тегов, каждый до 40 символов" />} />
      <TextField label="Заметки диспетчера" multiline minRows={3} value={draft.notes} onChange={e => setDraft({...draft, notes: e.target.value})} inputProps={{maxLength: 5000}} helperText="Видны только администраторам" />
      <TextField label="Сохранённые адреса" multiline minRows={2} value={draft.addresses} onChange={e => setDraft({...draft, addresses: e.target.value})} helperText="Каждый адрес с новой строки; до 20 адресов" />
      <TextField label="Индивидуальные условия" multiline minRows={2} value={draft.terms} onChange={e => setDraft({...draft, terms: e.target.value})} inputProps={{maxLength: 2000}} helperText="Условия для диспетчера. Стоимость заказа задаётся при оформлении." />
      {error && <Alert severity="error">{error}</Alert>}
      <Stack direction="row" spacing={1}><Button variant="contained" disabled={busy} onClick={save}>{busy ? 'Сохранение…' : 'Сохранить'}</Button><Button disabled={busy} onClick={() => setEditing(false)}>Отмена</Button></Stack>
    </Stack> : <Stack spacing={1}>
      <Stack direction="row" gap={0.5} flexWrap="wrap">{stored?.tags.map(tag => <Chip key={tag} label={tag} size="small" />)}</Stack>
      {stored?.color && <Chip sx={{alignSelf: 'flex-start'}} label={markColors.find(color => color.value === stored.color)?.label} />}
      {stored?.notes && <Typography sx={{whiteSpace: 'pre-wrap'}}>{stored.notes}</Typography>}
      {stored?.addresses.map(address => <Stack key={address} direction="row" justifyContent="space-between" gap={1}><Typography sx={{whiteSpace: 'pre-wrap'}}>{address}</Typography><Button size="small" onClick={async () => { try { await navigator.clipboard.writeText(address); } catch { setError('Не удалось скопировать адрес'); } }}>Копировать</Button></Stack>)}
      {stored?.terms && <Box><Typography variant="body2" color="text.secondary">Индивидуальные условия</Typography><Typography sx={{whiteSpace: 'pre-wrap'}}>{stored.terms}</Typography></Box>}
      {!stored && !crm.loading && !crm.error && <Typography color="text.secondary">Добавьте заметки, адреса и условия для диспетчеров.</Typography>}
      {error && <Alert severity="error">{error}</Alert>}
    </Stack>}
  </Box>;
}
export function OrderAnnotationEditor({ kind, orderId, status }: {kind: 'delivery' | 'taxi'; orderId: string; status: string}) {
  const crm = useCrm(), stored = crm.orders[`${kind}-${orderId}`];
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [draft, setDraft] = useState({color: '', notes: '', revision: 0});
  if (!['COMPLETED', 'CANCELLED', 'completed', 'cancelled'].includes(status)) return null;
  return <Box onClick={event => event.stopPropagation()}>
    <Button size="small" disabled={crm.loading || !!crm.error} onClick={() => {setDraft({color: stored?.color || '', notes: stored?.notes || '', revision: stored?.revision || 0}); setError(''); setOpen(true);}}>
      {stored?.color && <Box component="span" sx={{width: 10, height: 10, borderRadius: '50%', mr: 1, bgcolor: markColors.find(color => color.value === stored.color)?.hex}} />}
      {stored?.notes || stored?.color ? 'Отметка и заметка' : 'Добавить отметку'}
    </Button>
    {stored?.notes && <Typography variant="caption" title={stored.notes} sx={{display: 'block', maxWidth: 220, whiteSpace: 'pre-wrap'}}>{stored.notes.slice(0, 100)}{stored.notes.length > 100 ? '…' : ''}</Typography>}
    <Dialog open={open} onClose={() => !busy && setOpen(false)} maxWidth="sm" fullWidth><DialogTitle>Отметка заказа</DialogTitle><DialogContent>
      <Stack spacing={2} sx={{mt: 1}}><Typography variant="body2" color="text.secondary">{orderId} · Заметка видна только администраторам</Typography>
        <ColorField value={draft.color} onChange={color => setDraft({...draft, color})} />
        <TextField label="Заметка диспетчера" multiline minRows={4} value={draft.notes} onChange={e => setDraft({...draft, notes: e.target.value})} inputProps={{maxLength: 5000}} />
        {error && <Alert severity="error">{error}</Alert>}
      </Stack></DialogContent><DialogActions><Button disabled={busy} onClick={() => setOpen(false)}>Отмена</Button><Button variant="contained" disabled={busy} onClick={async () => {setBusy(true); try {await crm.saveOrder({...draft, kind, orderId}); setOpen(false);} catch (e: any) {setError(e.message || 'Не удалось сохранить');} finally {setBusy(false);}}}>{busy ? 'Сохранение…' : 'Сохранить'}</Button></DialogActions></Dialog>
  </Box>;
}
