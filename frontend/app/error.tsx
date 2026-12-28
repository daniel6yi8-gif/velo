'use client';
import { useEffect } from 'react';
import { Logo } from '../lib/ui';
export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return <main className="auth"><Logo /><h1>This page didn’t load</h1><p>Something broke on our side. If you were making a payment, check your wallet before paying again.</p><p><button className="primary" onClick={reset}>Try again</button></p></main>;
}
