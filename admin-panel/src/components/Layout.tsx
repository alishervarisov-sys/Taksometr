import React, { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { AdminBalanceAlerts } from './BalanceRequests';
import { useCrm } from './Crm';
import AdminShortcuts from './AdminShortcuts';
import InstallAdminApp from './InstallAdminApp';
import {
  Box, Drawer, AppBar, Toolbar, Typography, List, ListItem,
  ListItemButton, ListItemIcon, ListItemText, IconButton, Divider, Badge, Button, useMediaQuery
} from '@mui/material';
import type { Theme } from '@mui/material/styles';
import {
  Chat as ChatIcon,
  Dashboard as DashboardIcon,
  People as PeopleIcon,
  CalendarMonth as CalendarIcon,
  LocalShipping as DeliveryIcon,
  AttachMoney as TariffIcon,
  Map as MapIcon,
  Timeline as TimelineIcon,
  BarChart as StatsIcon,
  Insights as AnalyticsIcon,
  Menu as MenuIcon,
  Logout as LogoutIcon,
  AccountBalanceWallet as WalletIcon,
  VpnKey as KeyIcon,
  AdminPanelSettings as AdminIcon,
  AccountTree as TreeIcon,
  Telegram as TelegramIcon,
  LocalTaxi as TaxiIcon,
  Groups as ClientsIcon,
  EmojiEvents as TrophyIcon,
  SystemUpdate as SystemUpdateIcon,
  AutoAwesome as SmartDispatchIcon,
  TwoWheeler as RentalIcon,
} from '@mui/icons-material';

const drawerWidth = 260;

export function useCompactAdminLayout() {
  return useMediaQuery((theme: Theme) => `${theme.breakpoints.down('lg')}, (pointer: coarse) and (max-width: 1536px)`);
}

interface LayoutProps {
  onLogout: () => void;
  isSuperAdmin: boolean;
  children: React.ReactNode;
}

const Layout: React.FC<LayoutProps> = ({ onLogout, isSuperAdmin, children }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const compactLayout = useCompactAdminLayout();
  const [navigationOpen, setNavigationOpen] = useState(false);
  const crm = useCrm();

  useEffect(() => {
    setNavigationOpen(false);
  }, [compactLayout, location.key]);

  const menuItems = [
    { text: 'Dashboard', icon: <DashboardIcon />, path: '/' },
    { text: 'Курьеры', icon: <PeopleIcon />, path: '/couriers' },
    { text: 'Аренда скутеров', icon: <RentalIcon />, path: '/rentals' },
    { text: 'График смен', icon: <CalendarIcon />, path: '/courier-schedule' },
    { text: 'Победитель месяца', icon: <TrophyIcon sx={{ color: '#FFC107' }} />, path: '/winner' },
    { text: 'Доставки', icon: <DeliveryIcon />, path: '/deliveries' },
    { text: 'Smart Dispatch', icon: <SmartDispatchIcon />, path: '/smart-dispatch' },
    { text: 'Клиенты', icon: <ClientsIcon />, path: '/clients' },
    { text: 'Обращения курьеров', icon: <Badge badgeContent={crm.requests.length || undefined} color="error"><PeopleIcon /></Badge>, path: '/dispatcher-requests' },
    { text: 'Тарифы', icon: <TariffIcon />, path: '/tariffs' },
    { text: 'Комиссия', icon: <WalletIcon />, path: '/commission' },
    { text: 'Логины', icon: <KeyIcon />, path: '/credentials' },
    ...(isSuperAdmin ? [{ text: 'Админы', icon: <AdminIcon />, path: '/admins' }] : []),
    { text: 'Чаты курьеров', icon: <ChatIcon />, path: '/chats' },
    { text: 'Карта', icon: <MapIcon />, path: '/map' },
    { text: 'Трекинг', icon: <TimelineIcon />, path: '/tracking' },
    { text: 'Статистика', icon: <StatsIcon />, path: '/statistics' },
    { text: 'Аналитика', icon: <AnalyticsIcon />, path: '/analytics' },
    { text: 'Telegram Отчёт', icon: <TelegramIcon />, path: '/telegram-report' },
    { text: 'TAXI', icon: <TaxiIcon sx={{ color: '#3786F6' }} />, path: '/taxi', taxiItem: true },
    { text: 'Таксисты', icon: <PeopleIcon sx={{ color: '#3786F6' }} />, path: '/taxi-drivers', taxiItem: true },
    { text: 'Версии', icon: <SystemUpdateIcon />, path: '/app-versions' },
  ];

  const drawer = (
    <Box component="nav" id="admin-navigation" aria-label="Разделы админ-панели">
      <Toolbar>
        <Typography variant="h6" sx={{ fontWeight: 700, color: 'primary.main' }}>
          ZaKi Admin
        </Typography>
      </Toolbar>
      <Divider />
      <InstallAdminApp />
      <List>
        {menuItems.map((item) => (
          <ListItem key={item.text} disablePadding>
            <ListItemButton
              selected={location.pathname === item.path}
              aria-current={location.pathname === item.path ? 'page' : undefined}
              onClick={() => {
                navigate(item.path);
                setNavigationOpen(false);
              }}
              sx={{
                mx: 1,
                borderRadius: 2,
                ...(item.taxiItem && {
                  '& .MuiListItemText-primary': { fontWeight: 700, color: '#3786F6' },
                }),
                '&.Mui-selected': {
                  backgroundColor: 'primary.main',
                  color: 'white',
                  '& .MuiListItemIcon-root': { color: 'white' },
                  '& .MuiListItemText-primary': { color: 'white', fontWeight: 700 },
                  '&:hover': { backgroundColor: 'primary.dark' },
                },
              }}
            >
              <ListItemIcon>{item.icon}</ListItemIcon>
              <ListItemText primary={item.text} />
            </ListItemButton>
          </ListItem>
        ))}
      </List>
      <Divider />
      <List>
        <ListItem disablePadding>
          <ListItemButton onClick={onLogout} sx={{ mx: 1, borderRadius: 2 }}>
            <ListItemIcon><LogoutIcon /></ListItemIcon>
            <ListItemText primary="Выход" />
          </ListItemButton>
        </ListItem>
      </List>
    </Box>
  );

  return (
    <Box sx={{ display: 'flex', minHeight: '100dvh' }}>
      <Drawer
        variant={compactLayout ? 'temporary' : 'permanent'}
        open={!compactLayout || navigationOpen}
        onClose={() => setNavigationOpen(false)}
        ModalProps={{ keepMounted: true }}
        sx={{ width: compactLayout ? undefined : drawerWidth, flexShrink: 0, '& .MuiDrawer-paper': { width: drawerWidth } }}
      >
        {drawer}
      </Drawer>

      <Box sx={{ flexGrow: 1, minWidth: 0 }}>
        <AppBar position="sticky" sx={{ backgroundColor: 'white', color: 'text.primary', boxShadow: '0 1px 4px rgba(0,0,0,0.08)' }}>
          <Toolbar sx={{ gap: { xs: 0.5, sm: 1 }, '& .MuiIconButton-root': { minWidth: 44, minHeight: 44 } }}>
            {compactLayout && (
              <IconButton
                edge="start"
                aria-label="Меню навигации"
                aria-controls="admin-navigation"
                aria-expanded={navigationOpen}
                onClick={() => setNavigationOpen(true)}
              >
                <MenuIcon />
              </IconButton>
            )}
            <Typography variant="h6" noWrap sx={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: { xs: '1rem', sm: '1.25rem' } }}>
              {menuItems.find(i => i.path === location.pathname)?.text || 'ZaKi Admin'}
            </Typography>
            <AdminShortcuts />
            <Button aria-label="Обращения курьеров" onClick={() => navigate('/dispatcher-requests')} sx={{ minWidth: 44, minHeight: 44 }}>
              <Badge badgeContent={crm.requests.length} color="error">
                <ChatIcon sx={{ display: { xs: 'block', sm: 'none' } }} />
                <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>Обращения</Box>
              </Badge>
            </Button>
            <AdminBalanceAlerts />
          </Toolbar>
        </AppBar>
        <Box component="main" sx={{ p: { xs: 1.5, sm: 2, lg: 3 } }}>
          {children}
        </Box>
      </Box>
    </Box>
  );
};

export default Layout;
