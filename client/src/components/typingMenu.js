import { Keyboard, Volume1, Volume2, VolumeX, SlidersHorizontal } from 'lucide-react';
import { setTypingPrefs } from '../lib/typingPrefs';

export const TYPING_VOLUMES = [['Quiet', 0.5], ['Normal', 1], ['Loud', 1.7]];

/** The typing menu (sounds, pop-up keyboard, volume), shared by the sidebar and the editor rail. */
export function typingMenuItems(typing, { onOpenSettings } = {}) {
  return [
    { heading: 'Typing' },
    { label: 'Typing sounds', checked: !!typing.sound, icon: typing.sound ? Volume2 : VolumeX, onSelect: () => setTypingPrefs({ sound: !typing.sound }) },
    { label: 'Pop-up keyboard', checked: !!typing.keyboard, icon: Keyboard, onSelect: () => setTypingPrefs({ keyboard: !typing.keyboard }) },
    { label: 'Volume', icon: Volume1, disabled: !typing.sound, submenu: TYPING_VOLUMES.map(([label, v]) => ({ label, checked: typing.volume === v ? true : undefined, onSelect: () => setTypingPrefs({ volume: v }) })) },
    onOpenSettings && '-',
    onOpenSettings && { label: 'Typing settings…', icon: SlidersHorizontal, onSelect: onOpenSettings },
  ];
}
