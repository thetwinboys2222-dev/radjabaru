import {
  getRadjaProfile,
  radjaUrls,
  radjaHomeForRole,
  RADJA_BASE_PATH,
  dispatchRadjaHub,
} from './radja-access.js';

const urls = radjaUrls();
const ROUTES = [
  { prefix: new URL('Pesanan/', urls.home).pathname, roles: ['owner', 'buyer'] },
  { prefix: new URL('pegawai/', urls.home).pathname, roles: ['owner', 'employee'] },
  { prefix: new URL('inventory/', urls.home).pathname, roles: ['owner'] },
  { prefix: new URL('payroll/', urls.home).pathname, roles: ['owner'] },
];
/** Client route checks are UX only; Supabase RLS and server checks enforce access. */
export function guardRadjaRoute(pathname = window.location.pathname) {
  if (pathname === new URL(urls.home).pathname) {
    dispatchRadjaHub();
    return true;
  }
  const route = ROUTES.find(({ prefix }) => pathname.startsWith(prefix));
  if (!route) return true;
  const profile = getRadjaProfile();
  if (!profile) {
    if (pathname === new URL(urls.login).pathname) return false;
    const login = new URL(urls.login);
    login.searchParams.set(
      'next',
      pathname.startsWith(RADJA_BASE_PATH) ? pathname : RADJA_BASE_PATH,
    );
    window.location.replace(login.href);
    return false;
  }
  if (!route.roles.includes(profile.role)) {
    const target = radjaHomeForRole(profile.role);
    if (new URL(target).pathname !== pathname) window.location.replace(target);
    return false;
  }
  return true;
}
export function radjaRouteHome(role) {
  return radjaHomeForRole(role);
}
export { RADJA_BASE_PATH };
