const STEPS = [
  { title: "Enter your website URL", body: "Paste your store's address. No account needed." },
  { title: "Our browser engine analyses your website", body: "A real mobile browser visits your homepage, product listings, product pages, cart and checkout entry." },
  { title: "Receive a detailed improvement report", body: "Prioritised findings with screenshots, impact and specific recommendations." },
];

export function HowItWorks() {
  return (
    <section id="how-it-works" className="section section-alt">
      <div className="container">
        <div className="section-head">
          <p className="eyebrow">How it works</p>
          <h2>From URL to action plan</h2>
        </div>
        <ol className="steps">
          {STEPS.map((s, i) => (
            <li key={s.title} className="step">
              <span className="step-num">{i + 1}</span>
              <div>
                <h3>{s.title}</h3>
                <p>{s.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
