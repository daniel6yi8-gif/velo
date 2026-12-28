import Link from 'next/link';
import { Logo } from '../lib/ui';
export default function NotFound() {
  return <main className="auth"><Logo /><h1>Page not found</h1><p>The address may be mistyped, or the page may have moved.</p><p><Link href="/">Go to the home page</Link></p></main>;
}
