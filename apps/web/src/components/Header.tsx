import { Link } from "react-router-dom";

export function Header() {
  return (
    <header className="site-header">
      <div className="container header-inner">
        <Link to="/" className="brand" aria-label="Website Audit home">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 32 32" width="28" height="28">
              <rect width="32" height="32" rx="8" fill="currentColor" />
              <circle cx="14.5" cy="14.5" r="6.5" fill="none" stroke="#fff" strokeWidth="2.6" />
              <path d="M19.5 19.5 24 24" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
            </svg>
          </span>
          Website Audit
        </Link>
        <nav className="nav" aria-label="Primary">
          <a href="/#capabilities">What we audit</a>
          <a href="/#how-it-works">How it works</a>
        </nav>
      </div>
    </header>
  );
}
