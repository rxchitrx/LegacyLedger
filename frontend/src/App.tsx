import React from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { I18nProvider, useI18n } from "./i18n";
import { Layout } from "./components/Layout";
import { LoginPage } from "./pages/LoginPage";
import { ReleaseSummaryPage } from "./pages/shared/ReleaseSummaryPage";
import { PrivacyAuditPage } from "./pages/shared/PrivacyAuditPage";
import { OwnerEstatePage } from "./pages/owner/OwnerEstatePage";
import { OwnerDocumentsPage } from "./pages/owner/OwnerDocumentsPage";
import { OwnerExtractionsPage } from "./pages/owner/OwnerExtractionsPage";
import { OwnerAlertsPage } from "./pages/owner/OwnerAlertsPage";
import { ClaimantDocumentsPage } from "./pages/claimant/ClaimantDocumentsPage";
import { ClaimantAssetsPage } from "./pages/claimant/ClaimantAssetsPage";
import { ClaimantWorkflowPage } from "./pages/claimant/ClaimantWorkflowPage";
import { ClaimantReleaseRequestsPage } from "./pages/claimant/ClaimantReleaseRequestsPage";
import { ClaimantGuidancePage } from "./pages/claimant/ClaimantGuidancePage";
import type { UserRole } from "./types";

function RequireRole({ role, children }: { role: UserRole; children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const { t } = useI18n();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center font-mono text-xs text-[#71717A]">
        {t("common.hydratingSession")}
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== role) {
    return <Navigate to={user.role === "OWNER" ? "/owner/estate" : "/claimant/assets"} replace />;
  }
  return <>{children}</>;
}

function RootRedirect() {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to={user.role === "OWNER" ? "/owner/estate" : "/claimant/assets"} replace />;
}

export function App() {
  return (
    <I18nProvider>
      <AuthProvider>
        <BrowserRouter>
        <Routes>
          <Route path="/" element={<RootRedirect />} />
          <Route path="/login" element={<LoginPage />} />

          <Route
            path="/owner"
            element={
              <RequireRole role="OWNER">
                <Layout />
              </RequireRole>
            }
          >
            <Route index element={<Navigate to="estate" replace />} />
            <Route path="estate" element={<OwnerEstatePage />} />
            <Route path="documents" element={<OwnerDocumentsPage />} />
            <Route path="extractions" element={<OwnerExtractionsPage />} />
            <Route path="alerts" element={<OwnerAlertsPage />} />
            <Route path="release-summary" element={<ReleaseSummaryPage />} />
            <Route path="privacy" element={<PrivacyAuditPage />} />
          </Route>

          <Route
            path="/claimant"
            element={
              <RequireRole role="CLAIMANT">
                <Layout />
              </RequireRole>
            }
          >
            <Route index element={<Navigate to="assets" replace />} />
            <Route path="assets" element={<ClaimantAssetsPage />} />
            <Route path="documents" element={<ClaimantDocumentsPage />} />
            <Route path="workflows/:workflowId" element={<ClaimantWorkflowPage />} />
            <Route path="release-requests" element={<ClaimantReleaseRequestsPage />} />
            <Route path="guidance" element={<ClaimantGuidancePage />} />
            <Route path="release-summary" element={<ReleaseSummaryPage />} />
            <Route path="privacy" element={<PrivacyAuditPage />} />
          </Route>

          <Route path="*" element={<RootRedirect />} />
        </Routes>
      </BrowserRouter>
      </AuthProvider>
    </I18nProvider>
  );
}

export default App;