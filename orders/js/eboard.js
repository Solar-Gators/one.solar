/** Which positions are part of the E-board (200), asked and saved from Admin → Roles & permissions. */
import { supabase } from './supabase.js';

function unwrap({ data, error }) {
  if (error) throw new Error(error.message || 'Something went wrong.');
  return data;
}
/** The ids of who joins (on) or leaves the E-board when this position's tick changes. */
export const eboardWould = async (role, on) => unwrap(await supabase.rpc('eboard_would', { p_role: role, p_on: on })) || [];
/** Nothing is saved if that is somebody else by now than the people who were shown. */
export const setRoleEboard = async (role, on, people) => unwrap(await supabase.rpc('set_role_eboard', { p_role: role, p_on: on, p_people: people }));
