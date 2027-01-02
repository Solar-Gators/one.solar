/** #/admin/home: Admin → Home screen opens the home screen itself, ready to change (hub/home.js, ?edit). Its own file, as any settings page. */
import { appUrl } from '../../../shared/onesolar.js';

export const renderHomeScreen = () => location.replace(appUrl('?edit'));   // in its place: Back goes to where you came from
