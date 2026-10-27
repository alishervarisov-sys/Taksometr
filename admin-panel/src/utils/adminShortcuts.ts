export const shortcutDefinitions = [
  { id: 'newDelivery', label: 'Создать заказ доставки', path: '/deliveries', create: true, defaultBinding: 'F2' },
  { id: 'newTaxi', label: 'Создать заказ такси', path: '/taxi', create: true, defaultBinding: 'Shift+F2' },
  { id: 'deliveries', label: 'Доставки', path: '/deliveries', defaultBinding: 'Alt+Digit1' },
  { id: 'taxi', label: 'Такси', path: '/taxi', defaultBinding: 'Alt+Digit2' },
  { id: 'map', label: 'Карта', path: '/map', defaultBinding: 'Alt+Digit3' },
  { id: 'couriers', label: 'Курьеры', path: '/couriers', defaultBinding: 'Alt+Digit4' },
  { id: 'chats', label: 'Чаты курьеров', path: '/chats', defaultBinding: 'Alt+Digit5' },
  { id: 'help', label: 'Настройки горячих клавиш', defaultBinding: 'F1' },
] as const;

export type ShortcutId = typeof shortcutDefinitions[number]['id'];
export type ShortcutBindings = Record<ShortcutId, string>;
export const defaultBindings = Object.fromEntries(shortcutDefinitions.map(item => [item.id, item.defaultBinding])) as ShortcutBindings;
export const shortcutsStorageKey = (adminId: string) => `zaki:admin-shortcuts:v1:${adminId}`;

export function formatShortcut(binding: string): string {
  return binding ? binding.replace(/Key([A-Z])/g, '$1').replace(/Digit([0-9])/g, '$1').replace(/\+/g, ' + ') : 'Отключено';
}

export function bindingFromEvent(event: Pick<KeyboardEvent, 'code' | 'key' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey' | 'getModifierState'>): string | null {
  if (event.metaKey || event.getModifierState('AltGraph')) return null;
  const code = event.code || (/^F(?:[1-9]|1[0-2])$/.test(event.key) ? event.key : '');
  if (!/^(?:Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-2]))$/.test(code)) return null;
  return `${event.ctrlKey ? 'Ctrl+' : ''}${event.altKey ? 'Alt+' : ''}${event.shiftKey ? 'Shift+' : ''}${code}`;
}

export function bindingError(binding: string): string | null {
  if (!binding) return null;
  if (!/^(Ctrl\+)?(Alt\+)?(Shift\+)?(?:Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-2]))$/.test(binding)) return 'Используйте F1–F12 или букву/цифру с Ctrl либо Alt.';
  const code = binding.split('+').pop()!;
  if (!binding.includes('Ctrl+') && !binding.includes('Alt+') && !code.startsWith('F')) return 'Для буквы или цифры добавьте Ctrl либо Alt.';
  if ((/^(?:F5|F6|F11|F12)$/.test(code) && !binding.includes('Alt+')) ||
      (code === 'F4' && (binding.includes('Alt+') || binding.includes('Ctrl+'))) ||
      /^Ctrl\+(?:Shift\+)?(?:Digit[0-9]|Key[WTNLRPSFODHJUCVXAZYBIEGKMQ])$/.test(binding) ||
      /^Alt\+(?:Key[DF]|F[18])$/.test(binding)) return 'Это сочетание занято браузером или Windows. Выберите другое, например Ctrl + Alt + N.';
  return null;
}

export function bindingsError(bindings: ShortcutBindings): string | null {
  const used = new Map<string, string>();
  for (const item of shortcutDefinitions) {
    const binding = bindings[item.id];
    const error = typeof binding === 'string' ? bindingError(binding) : 'Некорректное сочетание.';
    if (error) return `${item.label}: ${error}`;
    if (!binding) continue;
    if (used.has(binding)) return `${formatShortcut(binding)} уже назначено: «${used.get(binding)}».`;
    used.set(binding, item.label);
  }
  return null;
}

export function readBindings(adminId: string): ShortcutBindings {
  try {
    const saved = JSON.parse(localStorage.getItem(shortcutsStorageKey(adminId)) || 'null');
    if (!saved || saved.version !== 1 || typeof saved.bindings !== 'object' || !saved.bindings) return { ...defaultBindings };
    const bindings = Object.fromEntries(shortcutDefinitions.map(item => [item.id,
      Object.prototype.hasOwnProperty.call(saved.bindings, item.id) ? saved.bindings[item.id] : item.defaultBinding,
    ])) as ShortcutBindings;
    return bindingsError(bindings) ? { ...defaultBindings } : bindings;
  } catch { return { ...defaultBindings }; }
}
