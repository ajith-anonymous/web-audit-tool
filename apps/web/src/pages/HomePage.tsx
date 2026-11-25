import { Capabilities } from "../components/Capabilities";
import { HowItWorks } from "../components/HowItWorks";
import { UrlForm } from "../components/UrlForm";

export function HomePage() {
  return (
    <>
      <section className="hero">
        <div className="container hero-inner">
          <p className="pill">E-commerce website intelligence</p>
          <h1>Understand What's Holding Your Website Back.</h1>
          <p className="hero-sub">
            Analyse your e-commerce website, identify UX issues, uncover conversion barriers and discover opportunities to improve
            your customer experience.
          </p>
          <UrlForm />
          <ul className="hero-points" aria-label="Highlights">
            <li>No signup required</li>
            <li>Real mobile browser</li>
            <li>Evidence-backed findings</li>
          </ul>
        </div>
      </section>
      <Capabilities />
      <HowItWorks />
    </>
  );
}
