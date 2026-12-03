import { Link, useLocation, useNavigate } from "react-router-dom";
import { IS_PREVIEW, previewSample, SAMPLE_ID } from "../lib/api";

export function Header() {
  const location = useLocation();
  const navigate = useNavigate();
  // Jump to a homepage section, navigating home first when on another page.
  const goTo = (id: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    const scroll = () => document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
    if (location.pathname === "/") scroll();
    else {
      navigate("/");
      setTimeout(scroll, 50);
    }
  };
  return (
    <>
    {IS_PREVIEW && (
      <div className="preview-banner" role="note">
        Preview: no backend is connected. URL checks run in your browser; audits are kept on this page only.
        {previewSample() && (
          <>
            {" "}
            <Link to={`/audits/${SAMPLE_ID}/report`}>See a real sample report →</Link>
          </>
        )}
      </div>
    )}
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
          <a href="/#capabilities" onClick={goTo("capabilities")}>What we audit</a>
          <a href="/#how-it-works" onClick={goTo("how-it-works")}>How it works</a>
        </nav>
      </div>
    </header>
    </>
  );
}
