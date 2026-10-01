import React, { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { useNavigate, Link } from 'react-router-dom';
import { Code2, ArrowRight } from 'lucide-react';

const MIN_PASSWORD_LENGTH = 8;

export default function ResetPassword() {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [hasRecoverySession, setHasRecoverySession] = useState(false);
  const navigate = useNavigate();

  // Supabase sends people here via a recovery link that establishes a
  // short-lived session; without it, updateUser({ password }) either fails
  // with a raw Supabase error string or, worse, silently changes whichever
  // account happens to already be signed in on this browser. Checking for
  // that session first lets us show a clear "this link is invalid/expired"
  // message instead.
  useEffect(() => {
    let cancelled = false;

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY' && !cancelled) {
        setHasRecoverySession(true);
        setCheckingSession(false);
      }
    });

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (cancelled) return;
      if (session) {
        setHasRecoverySession(true);
      }
      setCheckingSession(false);
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, []);

  const handleReset = async (e) => {
    e.preventDefault();
    setError(null);

    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      navigate('/dashboard');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-app-bg text-primary-text p-6">
      <div className="w-full max-w-md bg-[#101010] p-8 rounded-[2rem] border border-app-border shadow-2xl relative overflow-hidden">
        <div className="absolute inset-0 bg-noise opacity-10 pointer-events-none" />
        <div className="text-center mb-8 relative z-10">
          <div className="flex justify-center mb-4">
            <div className="bg-[#E1E0CC] text-black rounded p-2">
              <Code2 size={24} />
            </div>
          </div>
          <h3 className="text-2xl font-bold mb-2">Set New Password</h3>
          <p className="text-gray-400 text-sm">Enter your new password below.</p>
        </div>

        {checkingSession ? (
          <p className="relative z-10 text-center text-sm text-gray-500">Checking your reset link...</p>
        ) : !hasRecoverySession ? (
          <div className="relative z-10 flex flex-col gap-4">
            <div className="bg-red-500/10 border border-red-500/20 text-red-400 p-3 rounded-xl text-sm">
              This password reset link is invalid or has expired. Request a new one from the login page.
            </div>
            <Link
              to="/auth"
              className="w-full bg-primary text-black font-medium rounded-xl px-4 py-3 hover:bg-[#cfcca8] transition-colors flex justify-center items-center gap-2"
            >
              Back to Log In
            </Link>
          </div>
        ) : (
          <>
            {error && (
              <div className="relative z-10 bg-red-500/10 border border-red-500/20 text-red-400 p-3 rounded-xl text-sm mb-6">
                {error}
              </div>
            )}

            <form onSubmit={handleReset} className="flex flex-col gap-4 relative z-10">
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1.5">New Password</label>
                <input
                  type="password"
                  className="w-full bg-app-bg border border-app-border-strong rounded-xl px-4 py-3 text-primary-text placeholder-gray-600 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary transition-all"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  minLength={MIN_PASSWORD_LENGTH}
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1.5">Confirm Password</label>
                <input
                  type="password"
                  className="w-full bg-app-bg border border-app-border-strong rounded-xl px-4 py-3 text-primary-text placeholder-gray-600 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary transition-all"
                  placeholder="••••••••"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  minLength={MIN_PASSWORD_LENGTH}
                  required
                />
              </div>
              <button
                type="submit"
                className="w-full bg-primary text-black font-medium rounded-xl px-4 py-3 mt-4 hover:bg-[#cfcca8] transition-colors flex justify-center items-center gap-2 disabled:opacity-70"
                disabled={loading}
              >
                {loading ? 'Updating...' : 'Update Password'}
                {!loading && <ArrowRight size={18} />}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
