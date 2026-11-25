import { Link, Route, Routes } from "react-router-dom";
import { Footer } from "./components/Footer";
import { Header } from "./components/Header";
import { AuditPage } from "./pages/AuditPage";
import { HomePage } from "./pages/HomePage";
import { ReportPage } from "./pages/ReportPage";

export function App() {
  return (
    <div className="app">
      <Header />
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
