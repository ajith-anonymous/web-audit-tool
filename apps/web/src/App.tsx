import { Link, Route, Routes } from "react-router-dom";
import { Footer } from "./components/Footer";
import { Header } from "./components/Header";
import { API_BASE, IS_PREVIEW } from "./lib/api";

// A deployed site (not localhost) without an API address can't work; say so instead of failing on submit.
const missingApi =
  !IS_PREVIEW && import.meta.env.VITE_SAME_ORIGIN !== "1" && !API_BASE && !["localhost", "127.0.0.1"].includes(window.location.hostname);
import { AuditPage } from "./pages/AuditPage";
import { HomePage } from "./pages/HomePage";
import { ReportPage } from "./pages/ReportPage";

export function App() {
  return (
    <div className="app">
      <Header />
      {missingApi && (
        <div className="preview-banner" role="alert">
          This deployment isn't connected to the audit API. Set VITE_API_BASE_URL to the backend URL in the hosting settings and redeploy.
        </div>
      )}
      <main>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/audits/:id" element={<AuditPage />} />
          <Route path="/audits/:id/report" element={<ReportPage />} />
          <Route
            path="*"
            element={
              <div className="container narrow page-pad">
                <div className="card empty-state">
                  <h1>Page not found</h1>
                  <Link className="btn btn-primary" to="/">
                    Go home
                  </Link>
                </div>
              </div>
            }
          />
        </Routes>
      </main>
      <Footer />
    </div>
  );
}
