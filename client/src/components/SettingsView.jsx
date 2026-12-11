import { useState, useContext, useRef } from 'react';
import { Settings, User, Palette, Image as ImageIcon, Save, ChevronLeft, Keyboard, X } from 'lucide-react';
import { motion } from 'framer-motion';
import { ThemeContext } from '../lib/themeContext';
import { supabase } from '../lib/supabase';
import { useDialog } from './dialogContext';
import { useTypingPrefs, setTypingPrefs } from '../lib/typingPrefs';
import { useNotePrefs, setNotePrefs, alwaysHighlight, neverHighlight, resetHighlight } from '../lib/notePrefs';
import { keyPress } from '../lib/keySound';

const THEMES = [
  { id: 'gold', name: 'Gold', color: '#DEDBC8', hex: '222 219 200', secondaryColor: '#D4AF37', secondaryHex: '212 175 55' },
  { id: 'emerald', name: 'Emerald', color: '#10b981', hex: '16 185 129', secondaryColor: '#059669', secondaryHex: '5 150 105' },
  { id: 'blue', name: 'Blue', color: '#3b82f6', hex: '59 130 246', secondaryColor: '#2563eb', secondaryHex: '37 99 235' },
  { id: 'purple', name: 'Purple', color: '#8b5cf6', hex: '139 92 246', secondaryColor: '#7c3aed', secondaryHex: '124 58 237' },
  { id: 'rose', name: 'Rose', color: '#f43f5e', hex: '244 63 94', secondaryColor: '#e11d48', secondaryHex: '225 29 72' },
];

// Which keywords count, plus your own always / never lists.
function WordList({ label, hint, words, onAdd, onRemove, chipClass, placeholder }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    draft.split(',').map((w) => w.trim()).filter(Boolean).forEach(onAdd);
    setDraft('');
  };
  return (
    <div>
      <p className="text-sm font-medium text-ink">{label}</p>
      <p className="text-xs text-gray-500 mb-2">{hint}</p>
      <div className="flex flex-wrap items-center gap-1.5">
        {words.map((w) => (
          <span key={w} className={`flex items-center gap-1 rounded-md border border-app-border bg-surface px-2 py-0.5 text-xs ${chipClass}`}>
            {w}
            <button type="button" onClick={() => onRemove(w)} aria-label={`Remove ${w}`} className="text-ink-muted hover:text-danger">
              <X size={11} />
            </button>
          </span>
        ))}
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } }}
          onBlur={add}
          placeholder={placeholder}
          aria-label={label}
          className="min-w-[10rem] flex-1 rounded-md border border-app-border bg-surface-hover px-2 py-1 text-xs text-ink focus:outline-none focus:border-primary/50"
        />
      </div>
    </div>
  );
}

function CodeWordSettings({ prefs }) {
  const modes = [
    ['all', 'Every keyword', 'if, for, while, class… whenever you write them in lowercase'],
    ['smart', 'Only when it reads as code', 'if statement, for loop, if (x > 0) — leaves “for example” alone'],
  ];
  return (
    <div className="flex flex-col gap-4 border-l border-app-border pl-4">
      <div role="radiogroup" aria-label="Which keywords to highlight" className="flex flex-wrap gap-2">
        {modes.map(([id, label, hint]) => (
          <button key={id} type="button" role="radio" aria-checked={prefs.codeWordsMode === id} title={hint}
            onClick={() => setNotePrefs({ codeWordsMode: id })}
            className={`rounded-lg border px-3 py-1.5 text-left text-xs transition-all ${prefs.codeWordsMode === id ? 'bg-primary/10 border-primary text-primary' : 'bg-surface-bg border-app-border text-gray-500 hover:bg-surface-hover'}`}>
            <span className="block font-medium">{label}</span>
            <span className="block text-[11px] opacity-80">{hint}</span>
          </button>
        ))}
      </div>
      <WordList
        label="Your code words"
        hint="Always highlighted, in any note, any case — single words or phrases. Or select text in a note and choose “Highlight as code”."
        words={prefs.codeWordsAlways}
        onAdd={alwaysHighlight}
        onRemove={resetHighlight}
        chipClass="cw-custom"
        placeholder="Add a word, e.g. recursion, binary search"
      />
      <WordList
        label="Never highlight"
        hint="Words left as plain text even when they look like code."
        words={prefs.codeWordsNever}
        onAdd={neverHighlight}
        onRemove={resetHighlight}
        chipClass="text-ink-soft"
        placeholder="Add a word"
      />
    </div>
  );
}

export default function SettingsView({ session, onClose }) {
  const { alertAsync } = useDialog();
  const typing = useTypingPrefs();
  const notePrefs = useNotePrefs();
  const { bgType, setBgType, bgColor, setBgColor } = useContext(ThemeContext);
  const [activeTheme, setActiveTheme] = useState(localStorage.getItem('app_theme') || 'gold');
  const [customColor, setCustomColor] = useState(localStorage.getItem('app_custom_color') || '#ffffff');
  const [customSecondary, setCustomSecondary] = useState(localStorage.getItem('app_custom_secondary') || '#9ca3af');
  const colorInputRef = useRef(null);
  const secondaryInputRef = useRef(null);
  
  const userEmail = session?.user?.email;
  const [username, setUsername] = useState(session?.user?.user_metadata?.username || session?.user?.email?.split('@')[0] || '');
  const [password, setPassword] = useState('');
  const [isUpdatingProfile, setIsUpdatingProfile] = useState(false);

  const handleUpdateProfile = async () => {
    setIsUpdatingProfile(true);
    try {
      const updates = {};
      if (username !== session?.user?.user_metadata?.username) {
        updates.data = { username };
      }
      if (password) {
        updates.password = password;
      }
      if (Object.keys(updates).length > 0) {
        const { error } = await supabase.auth.updateUser(updates);
        if (error) throw error;
        await alertAsync('Profile updated', 'Your changes have been saved.');
        setPassword(''); // Clear password field after update
      }
    } catch (error) {
      await alertAsync('Update failed', error.message);
    } finally {
      setIsUpdatingProfile(false);
    }
  };

  const hexToRgb = (hex) => {
    let r = 0, g = 0, b = 0;
    if (hex.length === 4) {
      r = parseInt(hex[1] + hex[1], 16); g = parseInt(hex[2] + hex[2], 16); b = parseInt(hex[3] + hex[3], 16);
    } else if (hex.length === 7) {
      r = parseInt(hex.substring(1, 3), 16); g = parseInt(hex.substring(3, 5), 16); b = parseInt(hex.substring(5, 7), 16);
    }
    return `${r} ${g} ${b}`;
  };

  const handleThemeChange = (theme) => {
    setActiveTheme(theme.id);
    localStorage.setItem('app_theme', theme.id);
    localStorage.removeItem('app_custom_color');
    localStorage.removeItem('app_custom_secondary');
    document.documentElement.style.setProperty('--color-primary', theme.hex);
    document.documentElement.style.setProperty('--color-primary-hex', theme.color);
    document.documentElement.style.setProperty('--color-secondary', theme.secondaryHex);
    document.documentElement.style.setProperty('--color-secondary-hex', theme.secondaryColor);
  };

  const handleCustomColorChange = (e, isSecondary = false) => {
    const newColor = e.target.value;
    setActiveTheme('custom');
    localStorage.setItem('app_theme', 'custom');
    const rgb = hexToRgb(newColor);
    
    if (isSecondary) {
      setCustomSecondary(newColor);
      localStorage.setItem('app_custom_secondary', newColor);
      document.documentElement.style.setProperty('--color-secondary', rgb);
      document.documentElement.style.setProperty('--color-secondary-hex', newColor);
      
      // Ensure primary is also set so we don't end up with mixed custom/preset if they only change secondary first
      localStorage.setItem('app_custom_color', customColor);
    } else {
      setCustomColor(newColor);
      localStorage.setItem('app_custom_color', newColor);
      document.documentElement.style.setProperty('--color-primary', rgb);
      document.documentElement.style.setProperty('--color-primary-hex', newColor);
      
      // Ensure secondary is set
      localStorage.setItem('app_custom_secondary', customSecondary);
    }
  };

  const handleBgTypeChange = (type) => {
    setBgType(type);
    localStorage.setItem('app_bg_type', type);
  };

  const handleBgColorChange = (e) => {
    const newColor = e.target.value;
    setBgColor(newColor);
    localStorage.setItem('app_bg_color', newColor);
  };

  // The initial theme is now set in App.jsx!

  return (
    <div className="flex-1 overflow-y-auto z-10 text-primary-text relative">
      <div className="max-w-3xl mx-auto w-full px-8 pt-16 pb-20">
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center gap-3 mb-10 border-b border-app-border pb-6"
        >
          {onClose && (
            <button onClick={onClose} className="text-gray-400 hover:text-primary-text flex items-center gap-1.5 text-xs font-medium bg-surface-bg hover:bg-surface-hover border border-app-border px-2.5 py-1.5 rounded-lg transition-colors mr-2">
              <ChevronLeft size={16} /> Back
            </button>
          )}
          <Settings size={28} className="text-primary" />
          <h1 className="text-3xl font-medium tracking-tight text-primary-text">Settings</h1>
        </motion.div>

        {/* Typing Section */}
        <motion.section
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.05 }}
          id="typing"
          className="mb-12"
        >
          <h2 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-4 flex items-center gap-2">
            <Keyboard size={14} /> Typing &amp; writing
          </h2>
          <div className="bg-surface-bg border border-app-border rounded-xl p-6 shadow-xl flex flex-col gap-5">
            <div className="flex items-center justify-between gap-6">
              <div>
                <p className="text-sm font-medium text-ink">Highlight code words in notes</p>
                <p className="text-xs text-gray-500">Colours code inside normal sentences — <span className="cw cw-kw">if</span> statements, <span className="cw cw-member">this.next</span>, <span className="cw cw-member">arr[i]</span>, <span className="cw cw-fn">printf()</span>. Hover a keyword to see what it does.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={!!notePrefs.codeWords}
                aria-label="Highlight code words in notes"
                onClick={() => setNotePrefs({ codeWords: !notePrefs.codeWords })}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${notePrefs.codeWords ? 'bg-primary' : 'bg-divider-strong'}`}
              >
                <span className={`inline-block h-3 w-3 rounded-full bg-paper transition-transform ${notePrefs.codeWords ? 'translate-x-5' : 'translate-x-1'}`} />
              </button>
            </div>
            {notePrefs.codeWords && <CodeWordSettings prefs={notePrefs} />}
            {[
              ['sound', 'Mechanical keyboard sounds', 'A click and thock for every key you press, anywhere in the app.'],
              ['keyboard', 'Pop-up keyboard', 'A small keyboard on the side whose keys press down as you type. Drag it anywhere.'],
            ].map(([key, title, hint]) => (
              <div key={key} className="flex items-center justify-between gap-6">
                <div>
                  <p className="text-sm font-medium text-ink">{title}</p>
                  <p className="text-xs text-gray-500">{hint}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={!!typing[key]}
                  aria-label={title}
                  onClick={() => setTypingPrefs({ [key]: !typing[key] })}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${typing[key] ? 'bg-primary' : 'bg-divider-strong'}`}
                >
                  <span className={`inline-block h-3 w-3 rounded-full bg-paper transition-transform ${typing[key] ? 'translate-x-5' : 'translate-x-1'}`} />
                </button>
              </div>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <p className="text-sm font-medium text-ink">Sound volume</p>
              <div className="flex items-center gap-2">
                {[['Quiet', 0.5], ['Normal', 1], ['Loud', 1.7]].map(([label, v]) => (
                  <button key={label} type="button" aria-pressed={typing.volume === v} onClick={() => { setTypingPrefs({ volume: v }); keyPress('KeyJ', v); }}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-all ${typing.volume === v ? 'bg-primary/10 border-primary text-primary' : 'bg-surface-bg border-app-border text-gray-500 hover:bg-surface-hover'}`}>
                    {label}
                  </button>
                ))}
                <button type="button" onClick={() => keyPress('Space', typing.volume)} className="px-3 py-1.5 rounded-lg border border-app-border text-xs text-gray-500 hover:bg-surface-hover">Hear it</button>
              </div>
            </div>
          </div>
        </motion.section>

        {/* Profile Section */}
        <motion.section 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="mb-12"
        >
          <h2 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-4 flex items-center gap-2">
            <User size={14} /> Profile & Security
          </h2>
          <div className="bg-surface-bg border border-app-border rounded-xl p-6 shadow-xl">
            <div className="flex flex-col gap-5 max-w-md">
              <div>
                <label className="block text-[10px] text-gray-500 uppercase tracking-wider mb-2">Email Address (Read Only)</label>
                <div className="text-sm text-gray-500 bg-surface-hover px-4 py-2.5 rounded-lg border border-app-border w-full cursor-not-allowed">
                  {userEmail || <span className="font-code font-bold">developer@DEVSPAXE.com</span>}
                </div>
              </div>
              
              <div>
                <label className="block text-[10px] text-gray-500 uppercase tracking-wider mb-2">Username</label>
                <input 
                  type="text" 
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="text-sm text-primary-text bg-surface-hover px-4 py-2.5 rounded-lg border border-app-border w-full focus:outline-none focus:border-primary/50 transition-colors"
                  placeholder="Enter a username"
                />
              </div>

              <div>
                <label className="block text-[10px] text-gray-500 uppercase tracking-wider mb-2">New Password</label>
                <input 
                  type="password" 
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="text-sm text-primary-text bg-surface-hover px-4 py-2.5 rounded-lg border border-app-border w-full focus:outline-none focus:border-primary/50 transition-colors"
                  placeholder="Leave blank to keep current password"
                />
              </div>

              <div className="pt-2">
                <button 
                  onClick={handleUpdateProfile}
                  disabled={isUpdatingProfile || (!password && username === session?.user?.user_metadata?.username)}
                  className="flex items-center gap-2 bg-primary text-black px-5 py-2.5 rounded-xl text-sm font-bold hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed w-fit shadow-lg shadow-primary/20"
                >
                  <Save size={16} />
                  {isUpdatingProfile ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </div>
            
            <p className="text-xs text-gray-600 mt-6">Your profile details are managed securely by Supabase Auth.</p>
          </div>
        </motion.section>

        {/* Appearance Section */}
        <motion.section 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="mb-12"
        >
          <h2 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-4 flex items-center gap-2">
            <Palette size={14} /> Appearance
          </h2>
          <div className="bg-surface-bg border border-app-border rounded-xl p-6 shadow-xl">
            <label className="block text-[10px] text-gray-500 uppercase tracking-wider mb-4">Accent Color</label>
            <div className="flex flex-wrap gap-4">
              {THEMES.map(theme => (
                <button
                  key={theme.id}
                  onClick={() => handleThemeChange(theme)}
                  className={`w-12 h-12 rounded-full flex items-center justify-center transition-all ${activeTheme === theme.id ? 'ring-2 ring-offset-4 ring-offset-[#111] scale-110' : 'opacity-80 hover:scale-110 hover:opacity-100'}`}
                  style={{ background: `linear-gradient(135deg, ${theme.color} 50%, ${theme.secondaryColor} 50%)`, '--tw-ring-color': theme.color }}
                  title={theme.name}
                >
                  {activeTheme === theme.id && <div className="w-2 h-2 rounded-full bg-[#111] shadow-sm" />}
                </button>
              ))}
              
              <div className="flex items-center gap-2">
                <div className="relative">
                  <button
                    onClick={() => colorInputRef.current?.click()}
                    className={`w-12 h-12 rounded-full flex items-center justify-center transition-all overflow-hidden ${activeTheme === 'custom' ? 'ring-2 ring-offset-4 ring-offset-[#111] scale-110' : 'opacity-80 hover:scale-110 hover:opacity-100'}`}
                    style={{ background: 'conic-gradient(red, yellow, lime, aqua, blue, magenta, red)', '--tw-ring-color': customColor }}
                    title="Custom Primary Color"
                  >
                    <div className="w-10 h-10 rounded-full flex items-center justify-center" style={{ backgroundColor: customColor }}>
                      {activeTheme === 'custom' && <div className="w-2 h-2 rounded-full bg-[#111]" />}
                    </div>
                  </button>
                  <input
                    ref={colorInputRef}
                    type="color"
                    value={customColor}
                    onChange={(e) => handleCustomColorChange(e, false)}
                    className="absolute inset-0 opacity-0 pointer-events-none"
                  />
                </div>

                <div className="relative">
                  <button
                    onClick={() => secondaryInputRef.current?.click()}
                    className={`w-12 h-12 rounded-full flex items-center justify-center transition-all overflow-hidden ${activeTheme === 'custom' ? 'opacity-100' : 'opacity-50 hover:opacity-100'}`}
                    style={{ background: 'conic-gradient(red, yellow, lime, aqua, blue, magenta, red)' }}
                    title="Custom Secondary Color"
                  >
                    <div className="w-10 h-10 rounded-full flex items-center justify-center border-2 border-[#111]" style={{ backgroundColor: customSecondary }}>
                      {/* Inner dot */}
                    </div>
                  </button>
                  <input
                    ref={secondaryInputRef}
                    type="color"
                    value={customSecondary}
                    onChange={(e) => handleCustomColorChange(e, true)}
                    className="absolute inset-0 opacity-0 pointer-events-none"
                  />
                </div>
              </div>
            </div>
            <p className="text-xs text-gray-600 mt-6">Select a preset or pick custom primary and secondary colors.</p>
          </div>
        </motion.section>

        {/* Background Section */}
        <motion.section 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="mb-12"
        >
          <h2 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-4 flex items-center gap-2">
            <ImageIcon size={14} /> Background Style
          </h2>
          <div className="bg-surface-bg border border-app-border rounded-xl p-6 shadow-xl">
            <div className="flex flex-col gap-6">
              
              <div>
                <label className="block text-[10px] text-gray-500 uppercase tracking-wider mb-3">Background Type</label>
                <div className="flex gap-4">
                  <button
                    onClick={() => handleBgTypeChange('video')}
                    className={`px-4 py-2.5 rounded-xl border text-sm font-medium transition-all ${bgType === 'video' ? 'bg-primary/10 border-primary text-primary' : 'bg-surface-bg border-app-border text-gray-500 hover:bg-surface-hover'}`}
                  >
                    Cinematic Video
                  </button>
                  <button
                    onClick={() => handleBgTypeChange('solid')}
                    className={`px-4 py-2.5 rounded-xl border text-sm font-medium transition-all ${bgType === 'solid' ? 'bg-primary/10 border-primary text-primary' : 'bg-surface-bg border-app-border text-gray-500 hover:bg-surface-hover'}`}
                  >
                    Solid Color
                  </button>
                </div>
              </div>

              {bgType === 'solid' && (
                <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }}>
                  <label className="block text-[10px] text-gray-500 uppercase tracking-wider mb-3">Custom Solid Color</label>
                  <div className="flex items-center gap-4">
                    <input
                      type="color"
                      value={bgColor}
                      onChange={handleBgColorChange}
                      className="w-12 h-12 rounded-xl border border-app-border cursor-pointer bg-transparent p-0"
                    />
                    <div className="text-sm text-gray-400 font-mono">{bgColor.toUpperCase()}</div>
                  </div>
                </motion.div>
              )}

            </div>
          </div>
        </motion.section>

      </div>
    </div>
  );
}
