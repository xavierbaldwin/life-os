import { Suspense } from 'react';
import SettingsView from '@/components/SettingsView';
export const dynamic = 'force-dynamic';
export default function Settings() { return <Suspense><SettingsView /></Suspense>; }
