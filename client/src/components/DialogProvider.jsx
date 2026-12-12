import { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { DialogContext } from './dialogContext';

export function DialogProvider({ children }) {
  const [dialogState, setDialogState] = useState({
    isOpen: false,
    type: 'prompt', // 'prompt' | 'confirm'
    title: '',
    message: '',
    defaultValue: '',
    placeholder: '',
    resolve: null,
  });

  const [inputValue, setInputValue] = useState('');
  const inputRef = useRef(null);
  const keepRadioRef = useRef(null);
  const [deleteMode, setDeleteMode] = useState('keep');
  const [deleteTarget, setDeleteTarget] = useState('');

  const promptAsync = (title, message = '', defaultValue = '', placeholder = '') => {
    return new Promise((resolve) => {
      setInputValue(defaultValue);
      setDialogState({
        isOpen: true,
        type: 'prompt',
        title,
        message,
        defaultValue,
        placeholder,
        resolve,
      });
    });
  };

  const confirmAsync = (title, message = '') => {
    return new Promise((resolve) => {
      setDialogState({
        isOpen: true,
        type: 'confirm',
        title,
        message,
        resolve,
      });
    });
  };

  const alertAsync = (title, message = '') => {
    return new Promise((resolve) => {
      setDialogState({
        isOpen: true,
        type: 'alert',
        title,
        message,
        resolve,
      });
    });
  };

  const deleteAsync = ({ kind, name = '', counts = null, targets = [] }) => {
    return new Promise((resolve) => {
      setDeleteMode('keep');
      setDeleteTarget(targets[0]?.id ?? '');
      setDialogState({
        isOpen: true,
        type: 'delete',
        title: kind === 'subject' ? 'Delete subject?' : 'Delete notebook?',
        message: '',
        kind,
        name,
        counts,
        targets,
        resolve,
      });
    });
  };

  const closeDialog = () => {
    setDialogState((prev) => ({ ...prev, isOpen: false }));
  };

  const handleConfirm = () => {
    if (dialogState.resolve) {
      if (dialogState.type === 'delete') {
        dialogState.resolve(
          deleteMode === 'all' ? { mode: 'all' }
            : dialogState.kind === 'notebook' ? { mode: 'keep', targetId: deleteTarget }
            : { mode: 'keep' }
        );
      } else if (dialogState.type === 'prompt') {
        dialogState.resolve(inputValue);
      } else {
        dialogState.resolve(true);
      }
    }
    closeDialog();
  };

  const handleCancel = () => {
    if (dialogState.resolve) {
      if (dialogState.type === 'prompt' || dialogState.type === 'delete') {
        dialogState.resolve(null);
      } else {
        dialogState.resolve(false);
      }
    }
    closeDialog();
  };

  useEffect(() => {
    if (dialogState.isOpen && dialogState.type === 'prompt' && inputRef.current) {
      setTimeout(() => inputRef.current.focus(), 100);
    }
    if (dialogState.isOpen && dialogState.type === 'delete') {
      const t = setTimeout(() => keepRadioRef.current?.focus(), 50);
      return () => clearTimeout(t);
    }
  }, [dialogState.isOpen, dialogState.type]);

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') {
      if (dialogState.type === 'delete') return;
      e.preventDefault();
      handleConfirm();
    } else if (e.key === 'Escape') {
      handleCancel();
    }
  };

  return (
    <DialogContext.Provider value={{ promptAsync, confirmAsync, alertAsync, deleteAsync }}>
      {children}
      <AnimatePresence>
        {dialogState.isOpen && (
          <div role="dialog" aria-modal="true" aria-label={dialogState.title} onKeyDown={dialogState.type === 'delete' ? (e) => { if (e.key === 'Escape') handleCancel(); } : undefined} className="fixed inset-0 z-50 flex items-center justify-center pointer-events-auto">
            {/* Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/60 backdrop-blur-md"
              onClick={handleCancel}
            />

            {/* Modal Box */}
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              className="relative w-full max-w-sm bg-[#111] border border-white/[0.08] rounded-2xl shadow-2xl p-6 overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Subtle top highlight */}
              <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-transparent via-primary/30 to-transparent" />

              <h2 className="text-lg font-bold text-white mb-2">{dialogState.title}</h2>
              
              {dialogState.message && (
                <p className="text-sm text-gray-400 mb-6 leading-relaxed">
                  {dialogState.message}
                </p>
              )}

              {dialogState.type === 'prompt' && (
                <div className="mb-6">
                  <input
                    ref={inputRef}
                    type="text"
                    value={inputValue}
                    onChange={(e) => setInputValue(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder={dialogState.placeholder}
                    className="w-full bg-black/40 border border-white/[0.1] rounded-xl px-4 py-3 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-primary/50 focus:ring-1 focus:ring-primary/50 transition-all"
                  />
                </div>
              )}

              {dialogState.type === 'delete' && (
                <div className="mb-6 space-y-3 text-sm text-gray-300">
                  {dialogState.name && (
                    <p className="text-gray-400">
                      “{dialogState.name}”
                      {dialogState.counts && ` · ${Object.entries(dialogState.counts).map(([k, v]) => `${v} ${k}`).join(', ')}`}
                    </p>
                  )}
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      ref={keepRadioRef}
                      type="radio"
                      name="delete-mode"
                      checked={deleteMode === 'keep'}
                      onChange={() => setDeleteMode('keep')}
                      className="mt-1"
                    />
                    <span className="flex-1">
                      {dialogState.kind === 'subject' ? 'Keep its notebooks (they become uncategorised)' : 'Keep its notes and move them to:'}
                      {dialogState.kind === 'notebook' && (
                        <select
                          value={deleteTarget}
                          onChange={(e) => { setDeleteTarget(e.target.value); setDeleteMode('keep'); }}
                          disabled={deleteMode !== 'keep'}
                          aria-label="Move notes to"
                          className="mt-2 w-full bg-black/40 border border-white/[0.1] rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-primary/50 focus:ring-1 focus:ring-primary/50 disabled:opacity-50"
                        >
                          {dialogState.targets.map((t) => (
                            <option key={t.id} value={t.id}>{t.title || 'Untitled'}</option>
                          ))}
                        </select>
                      )}
                    </span>
                  </label>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="delete-mode"
                      checked={deleteMode === 'all'}
                      onChange={() => setDeleteMode('all')}
                      className="mt-1"
                    />
                    <span>
                      {dialogState.kind === 'subject'
                        ? 'Delete the subject and everything in it: all notebooks and notes'
                        : 'Delete the notebook and all its notes'}
                    </span>
                  </label>
                  <p className="text-xs text-red-400">This is permanent. Nothing goes to the trash.</p>
                </div>
              )}

              <div className="flex gap-3 justify-end mt-2">
                {dialogState.type !== 'alert' && (
                  <button
                    onClick={handleCancel}
                    className="px-4 py-2 rounded-xl text-sm font-medium text-gray-400 hover:text-white hover:bg-white/[0.05] transition-colors"
                  >
                    Cancel
                  </button>
                )}
                <button
                  onClick={handleConfirm}
                  className={`px-5 py-2 rounded-xl text-sm font-medium hover:opacity-90 active:scale-95 transition-all shadow-lg shadow-primary/20 ${
                    dialogState.type === 'confirm' || dialogState.type === 'delete' ? 'bg-red-500 text-white shadow-red-500/20' : 'bg-primary text-black'
                  }`}
                >
                  {dialogState.type === 'prompt' ? 'Confirm' : dialogState.type === 'alert' ? 'Got it' : dialogState.type === 'delete' ? (deleteMode === 'all' ? 'Delete everything' : 'Delete') : 'Yes, continue'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </DialogContext.Provider>
  );
}
