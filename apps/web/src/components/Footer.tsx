export function Footer() {
  return (
    <footer className="site-footer">
      <div className="container footer-inner">
        <span>© {new Date().getFullYear()} Website Audit</span>
        <span className="muted">We only visit public pages. We never place real orders or bypass access controls.</span>
      </div>
    </footer>
  );
}
