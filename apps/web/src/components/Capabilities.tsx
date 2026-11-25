const ITEMS: { title: string; body: string; icon: string }[] = [
  { title: "Mobile UX Analysis", body: "Tested on a real 390px mobile browser with touch enabled.", icon: "M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm3 17h2" },
  { title: "Website Performance", body: "Core Web Vitals, heavy assets, failed requests and layout shifts.", icon: "M13 2 4 14h7l-1 8 9-12h-7l1-8Z" },
  { title: "Homepage Audit", body: "Value proposition, navigation, hero, social proof and CTAs.", icon: "M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1v-9Z" },
  { title: "Product Listing Audit", body: "Filters, sorting, pricing clarity, badges and grid layout.", icon: "M4 4h7v7H4V4Zm9 0h7v7h-7V4ZM4 13h7v7H4v-7Zm9 0h7v7h-7v-7Z" },
  { title: "Product Detail Page Audit", body: "Imagery, variants, reviews, delivery info and sticky CTAs.", icon: "M4 5h16v14H4V5Zm4 10 3-4 2 3 2-2 3 3" },
  { title: "Cart Experience", body: "Add to cart, quantity changes, totals and free-shipping cues.", icon: "M3 4h2l2.4 11h10.2L20 8H6.2M9 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm8 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" },
  { title: "Checkout Experience", body: "Guest checkout, payment options, COD, coupons and summary.", icon: "M3 7h18v10H3V7Zm0 4h18M7 15h3" },
  { title: "Trust & Conversion Analysis", body: "Policies, reviews, security cues and conversion barriers.", icon: "M12 3 5 6v5c0 4.4 3 8.4 7 10 4-1.6 7-5.6 7-10V6l-7-3Zm-3 9 2 2 4-4" },
];

export function Capabilities() {
  return (
    <section id="capabilities" className="section">
      <div className="container">
        <div className="section-head">
          <p className="eyebrow">What we audit</p>
          <h2>Every step of the shopping journey</h2>
          <p className="lead">Evidence-based checks across the pages that decide whether a visitor becomes a customer.</p>
        </div>
        <ul className="cap-grid">
          {ITEMS.map((it) => (
            <li key={it.title} className="card cap-card">
              <span className="cap-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="22" height="22">
                  <path d={it.icon} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
              <h3>{it.title}</h3>
              <p>{it.body}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
