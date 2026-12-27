import { Component, type ReactNode, useEffect, useLayoutEffect } from "react";
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router";
import type { Bill, Session } from "./api";
import { useKept, usePack } from "./kept";
import { Alerts, Live, useLive } from "./live";
import { may, movedTo } from "./nav";
import { keepMessages } from "./phone";
import { Shell } from "./Shell";
import { useScanner } from "./scanner";
import { AccountingScreen } from "./screens/Accounting";
import { AllergensScreen } from "./screens/Allergens";
import { ApiDocs } from "./screens/ApiDocs";
import { AttendanceScreen } from "./screens/Attendance";
import { AuditLog } from "./screens/AuditLog";
import { BackupsScreen } from "./screens/Backups";
import { OrdersScreen } from "./screens/Billing";
import { BookingCalendar } from "./screens/BookingCalendar";
import { BookingsScreen, BookingWindow } from "./screens/Bookings";
import { BuzzersScreen } from "./screens/Buzzers";
import { ApiKeysScreen, IntegrationsScreen, WebhooksScreen } from "./screens/Connections";
import { CustomerExperienceScreen } from "./screens/CustomerExperience";
import { CustomerScreensScreen } from "./screens/CustomerScreens";
import { CustomerScreen, CustomersScreen } from "./screens/Customers";
import { DashboardScreen } from "./screens/Dashboard";
import { ChoosePassword, ForgotPassword, ResetPassword, SetUp, SignIn } from "./screens/Entrance";
import { ComplaintsScreen, RatingsScreen } from "./screens/Feedback";
import { FinanceScreen } from "./screens/Finance";
import { InventoryScreen } from "./screens/Inventory";
import { JournalScreen } from "./screens/Journal";
import { KitchenScreen } from "./screens/Kitchen";
import { MarketingScreen } from "./screens/Marketing";
import { MenuScreen } from "./screens/MenuEditor";
import { PhotosScreen } from "./screens/MenuTools";
import { MyAccount } from "./screens/MyAccount";
import { needsALook, OfflineScreen } from "./screens/Offline";
import { OnlinePaymentsScreen, PaymentProviderScreen } from "./screens/OnlinePayments";
import { OperationsScreen } from "./screens/Operations";
import { OrderWindow } from "./screens/OrderDialog";
import { OwedScreen } from "./screens/Owed";
import { PhonesScreen } from "./screens/Phones";
import { PosScreen } from "./screens/Pos";
import { PrintingScreen } from "./screens/Printing";
import { BomsScreen, YieldScreen } from "./screens/Production";
import { ProfileScreen, TaxScreen } from "./screens/Profile";
import { ProcurementScreen, PurchaseScreen, PurchasesScreen, ReturnsScreen } from "./screens/Purchasing";
import { QrScreen } from "./screens/Qr";
import { RecipesScreen } from "./screens/Recipes";
import { ReportsScreen } from "./screens/Reports";
import { RolesScreen } from "./screens/Roles";
import { TwoStep } from "./screens/Security";
import { AdvancedScreen, SettingsFrame } from "./screens/Settings";
import { StaffScreen } from "./screens/Staff";
import { AreasScreen, ShoppingListScreen, StockReportScreen, StockTakeScreen, SuppliersScreen, TransfersScreen, WasteScreen } from "./screens/StockLists";
import { TableBoardScreen } from "./screens/TableBoard";
import { TablesScreen } from "./screens/Tables";
import { TableTagsScreen } from "./screens/TableTags";
import { TeamScreen } from "./screens/Team";
import { WebsiteScreen } from "./screens/Website";
import { WorkspaceScreen } from "./screens/Workspace";
import { useMe, useSession, useSessionWatch } from "./session";
import { showTheme } from "./theme";
import { Toasts } from "./toast";
import { Button, Loading, PageHead } from "./ui";
import { many, t } from "./words";

type Page = { path: string; needs?: string; element: ReactNode };
/* Any one of the permissions in `needs` opens a page, none means everybody. What a person may not open leads home. */
const PAGES: Page[] = [
  { path: "workspace", element: <WorkspaceScreen /> },
  { path: "dashboard", needs: "see_sales", element: <DashboardScreen /> },
  { path: "pos", needs: "take_orders", element: <PosScreen key="pos" /> },
  { path: "dine-in", needs: "take_orders", element: <PosScreen key="dine-in" dineIn /> },
  { path: "orders", needs: "take_orders", element: <OrdersScreen /> },
  { path: "orders/:orderId", needs: "take_orders watch_service manage_orders take_payments", element: <OneOrder /> },
  { path: "orders/:orderId/:then", needs: "take_orders watch_service manage_orders take_payments", element: <OneOrder /> },
  { path: "orders/bills/:billId", needs: "take_payments see_sales", element: <OneBill /> },
  { path: "orders/online", needs: "take_payments see_sales", element: <OnlinePaymentsScreen /> },
  { path: "tables", needs: "take_orders watch_service manage_tables", element: <TablesScreen /> },
  { path: "tables/live", needs: "take_orders watch_service manage_tables", element: <TableBoardScreen /> },
  { path: "tables/cards", needs: "manage_tables edit_website", element: <QrScreen /> },
  { path: "tables/nfc", needs: "manage_tables", element: <TableTagsScreen /> },
  { path: "reservations", needs: "manage_bookings", element: <BookingsScreen /> },
  { path: "reservations/calendar", element: <BookingCalendar /> },
  { path: "allergens", needs: "declare_allergens confirm_allergens edit_restaurant", element: <AllergensScreen /> },
  { path: "menu", needs: "manage_menu take_orders take_payments see_sales", element: <MenuScreen /> },
  { path: "menu/photos", needs: "manage_menu", element: <PhotosScreen /> },
  { path: "kds", needs: "work_kitchen", element: <KitchenScreen /> },
  { path: "customers", needs: "see_customers", element: <CustomersScreen /> },
  { path: "customers/dues", needs: "take_payments see_sales", element: <OwedScreen /> },
  { path: "customers/ratings", needs: "read_feedback", element: <RatingsScreen /> },
  { path: "customers/complaints", needs: "read_feedback", element: <ComplaintsScreen /> },
  { path: "customers/:customerId", needs: "see_customers", element: <CustomerScreen /> },
  { path: "inventory", needs: "manage_stock", element: <InventoryScreen /> },
  { path: "inventory/areas", needs: "manage_stock", element: <AreasScreen /> },
  { path: "inventory/stock-take", needs: "manage_stock", element: <StockTakeScreen /> },
  { path: "inventory/shopping-list", needs: "manage_stock", element: <ShoppingListScreen /> },
  { path: "inventory/journal", needs: "see_stock", element: <JournalScreen /> },
  { path: "inventory/stock-report", needs: "manage_stock", element: <StockReportScreen /> },
  { path: "inventory/recipes", needs: "manage_stock", element: <BomsScreen /> },
  { path: "inventory/yield-analysis", needs: "manage_stock", element: <YieldScreen /> },
  { path: "inventory/suppliers", needs: "manage_stock", element: <SuppliersScreen /> },
  { path: "inventory/purchase-orders", needs: "manage_stock", element: <PurchasesScreen /> },
  { path: "inventory/purchase-orders/:purchaseId", needs: "manage_stock", element: <PurchaseScreen /> },
  { path: "inventory/procurement", needs: "manage_stock", element: <ProcurementScreen /> },
  { path: "inventory/purchase-returns", needs: "manage_stock", element: <ReturnsScreen /> },
  { path: "inventory/transfers", needs: "manage_stock", element: <TransfersScreen /> },
  { path: "inventory/waste", needs: "see_stock", element: <WasteScreen /> },
  { path: "recipes", needs: "see_stock", element: <RecipesScreen /> },
  { path: "team", needs: "manage_team plan_staff pay_wages", element: <TeamScreen /> },
  { path: "accounting", needs: "record_expenses see_profit", element: <AccountingScreen /> },
  { path: "reports", needs: "see_sales", element: <ReportsScreen /> },
  { path: "marketing", needs: "manage_offers", element: <MarketingScreen /> },
  { path: "operations", needs: "keep_papers", element: <OperationsScreen /> },
  { path: "attendance", element: <AttendanceScreen /> },
  { path: "website", needs: "edit_website", element: <WebsiteScreen /> },
  { path: "settings", needs: "edit_restaurant", element: <ProfileScreen /> },
  { path: "settings/customer-experience", needs: "edit_restaurant", element: <CustomerExperienceScreen /> },
  { path: "settings/staff", needs: "edit_roles", element: <StaffScreen /> },
  { path: "settings/roles", needs: "edit_roles", element: <RolesScreen /> },
  { path: "settings/devices", needs: "edit_restaurant", element: <PhonesScreen /> },
  { path: "settings/printing", needs: "edit_restaurant", element: <PrintingScreen /> },
  { path: "settings/customer-screen", needs: "edit_restaurant", element: <CustomerScreensScreen /> },
  { path: "settings/buzzers", needs: "edit_restaurant", element: <BuzzersScreen /> },
  { path: "settings/payment-gateways", needs: "edit_restaurant", element: <PaymentProviderScreen /> },
  { path: "settings/tax", needs: "edit_restaurant", element: <TaxScreen /> },
  { path: "settings/finance", needs: "edit_restaurant", element: <FinanceScreen /> },
  { path: "settings/security", needs: "edit_restaurant", element: <TwoStep /> },
  { path: "settings/advanced", needs: "edit_restaurant", element: <AdvancedScreen /> },
  { path: "settings/audit-log", needs: "edit_restaurant", element: <AuditLog /> },
  { path: "settings/backup", needs: "edit_restaurant", element: <BackupsScreen /> },
  { path: "settings/integrations", needs: "edit_restaurant", element: <IntegrationsScreen /> },
  { path: "settings/api-keys", needs: "edit_restaurant", element: <ApiKeysScreen /> },
  { path: "settings/webhooks", needs: "edit_restaurant", element: <WebhooksScreen /> },
  { path: "docs/api", element: <ApiDocs /> },
];

/** The address of one order, on a kitchen ticket or in a message: the window opens over the list, or over the workspace for those without it. */
function OneOrder() {
  const { orderId } = useParams();
  return <Navigate to={`${may(useMe(), "take_orders") ? "/orders" : "/workspace"}?see=${orderId}`} replace />;
}

function OneBill() {
  const { data: bill, error } = useLive<Bill>(`bills/${useParams().billId}`);
  const home = may(useMe(), "take_orders") ? "/orders" : "/workspace";
  return bill ? <Navigate to={`${home}?see=${bill.order.id}`} replace /> : <Loading error={error} />;
}

export function App() {
  const { data: session, error, errorUpdateCount } = useSession();
  const pack = usePack();
  const { me } = session ?? {};
  useLayoutEffect(() => {
    if (me !== undefined) showTheme(me);
  }, [me]);
  if (!session && errorUpdateCount && pack) {
    // Opened without a connection. (`error` is empty again while it asks once more, which would close what is open here.) Who is here is only known again when there is one.
    return (
      <div className="min-h-dvh md:grid md:grid-cols-[13.5rem_minmax(0,1fr)]">
        <p className="truncate border-border bg-card px-5 py-4 text-base font-semibold max-md:border-b md:border-r">{pack.restaurant}</p>
        <main className="mx-auto w-full max-w-6xl p-4 max-md:pb-24 md:p-8">
          <OfflineScreen />
        </main>
      </div>
    );
  }
  if (!session) {
    return (
      <main className="p-6">
        <Loading error={error} />
      </main>
    );
  }
  if (!session.set_up) return <SetUp />;
  if (!session.me) {
    return (
      <Routes>
        <Route path="forgot" element={<ForgotPassword />} />
        <Route path="reset/:who/:token" element={<ResetPassword />} />
        <Route path="*" element={<SignIn />} />
      </Routes>
    );
  }
  if (session.me.must_change_password) return <ChoosePassword />;
  return <Workspace session={session} />;
}

function Workspace({ session }: { session: Session }) {
  useSessionWatch(session.idle_seconds);
  const go = useNavigate();
  useEffect(() => {
    void keepMessages();
  }, [session.me?.id]);
  useEffect(() => {
    // Somebody tapped a message of this app, see worker.ts.
    const open = ({ data, ports }: MessageEvent) => {
      if (typeof data?.open !== "string" || (data.who && data.who !== session.me?.id)) return; // for the person of another tab
      ports[0]?.postMessage("mine");
      void go(data.open);
    };
    navigator.serviceWorker?.addEventListener("message", open);
    return () => navigator.serviceWorker?.removeEventListener("message", open);
  }, [go, session.me?.id]);
  return (
    <Live>
      <Alerts />
      <Rooms />
    </Live>
  );
}

function Rooms() {
  const me = useMe();
  const { pathname, search } = useLocation();
  const go = useNavigate();
  const mine = PAGES.filter((page) => may(me, page.needs));
  // The code on a kitchen ticket or on a number from the kiosk opens its order.
  useScanner((code) => {
    const order = code.match(/\/staff\/orders\/(\d{1,12})$/)?.[1];
    const opens = Boolean(order) && may(me, "take_orders watch_service manage_orders take_payments");
    if (opens) void go(`${pathname}?see=${order}`);
    return opens;
  });
  const moved = movedTo(pathname);
  if (moved !== pathname) return <Navigate to={moved + (moved.includes("?") ? search.replace("?", "&") : search)} replace />;
  return (
    <Shell>
      <KeptHere me={me.id} />
      <Catch key={pathname}>
        <Routes>
          <Route path="me" element={<MyAccount />} />
          <Route path="offline" element={<OfflineScreen me={me} />} />
          {mine.map((page) => (
            <Route key={page.path} path={page.path} element={page.path.startsWith("settings") ? <SettingsFrame>{page.element}</SettingsFrame> : page.element} />
          ))}
          {/* Like the page of another role: everybody has a workspace. */}
          <Route path="*" element={<Navigate to="/workspace" replace />} />
        </Routes>
        <OrderWindow />
        <BookingWindow />
        <Toasts />
      </Catch>
    </Shell>
  );
}

/** Something was kept on this device without a connection, and the server refused it or its person must look at it first. */
function KeptHere({ me }: { me: number }) {
  const n = needsALook(useKept(), me);
  const { pathname } = useLocation();
  if (!n || pathname === "/offline") return null;
  return (
    <p role="alert" className="mb-4 rounded-md border border-primary px-4 py-3">
      {many(n, "{n} thing you kept without a connection needs a look.", "{n} things you kept without a connection need a look.")}{" "}
      <Link to="/offline" className="font-medium text-primary underline">
        {t("Look at it")}
      </Link>
    </p>
  );
}

/** A fault on one screen must not take the others with it. */
class Catch extends Component<{ children: ReactNode }> {
  override state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });
  override render() {
    if (!this.state.broken) return this.props.children;
    return (
      <>
        <PageHead title={t("This screen stopped working")} />
        <p className="mb-4 text-muted-foreground">{t("Nothing you saved is lost. Load it again, or go on with another screen.")}</p>
        <Button kind="main" onClick={() => location.reload()}>
          {t("Load again")}
        </Button>
      </>
    );
  }
}
