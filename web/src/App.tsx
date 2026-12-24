import { useMutation } from "@tanstack/react-query";
import { Component, type ReactNode, useEffect, useState } from "react";
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from "react-router";
import { call, type Session } from "./api";
import { Alerts, Live, useAlerts, useUnread } from "./live";
import { AllergensScreen } from "./screens/Allergens";
import { ApprovalsScreen, RequestsScreen } from "./screens/Approvals";
import { AuditLog } from "./screens/AuditLog";
import { BackupsScreen } from "./screens/Backups";
import { BillScreen } from "./screens/Bill";
import { BillingScreen, BillsScreen, OrderToBill } from "./screens/Billing";
import { BookingsScreen } from "./screens/Bookings";
import { BankScreen, BudgetsScreen, ProfitScreen } from "./screens/Books";
import { BuzzersScreen } from "./screens/Buzzers";
import { DeliveriesScreen, DeliveryScreen, InvoiceScreen, InvoicesScreen, NewDeliveryScreen, NewInvoiceScreen, NewPurchaseScreen, OffersScreen, PricesCheckScreen, PurchaseScreen, PurchasesScreen, ShoppingScreen, SuppliersScreen } from "./screens/Buying";
import { DayScreen, DaysScreen } from "./screens/Days";
import { EmergencyScreen } from "./screens/Emergency";
import { ChoosePassword, ForgotPassword, ResetPassword, SetUp, SignIn } from "./screens/Entrance";
import { ExpenseSetupScreen, ExpensesScreen, PettyCashScreen } from "./screens/Expenses";
import { FeedbackScreen } from "./screens/Feedback";
import { PlanEditor } from "./screens/FloorPlan";
import { GuestOrdersScreen } from "./screens/GuestOrders";
import { GuestRulesScreen } from "./screens/GuestRules";
import { KioskScreen } from "./screens/Kiosk";
import { KitchenScreen, SoldOutScreen } from "./screens/Kitchen";
import { KitchenReportScreen } from "./screens/KitchenReport";
import { KitchenTodayScreen } from "./screens/KitchenToday";
import { DocumentScreen, DocumentsScreen } from "./screens/Documents";
import { EquipmentScreen } from "./screens/Equipment";
import { DishForm, MenuScreen } from "./screens/MenuEditor";
import { CoursesScreen, MenuFileScreen, PhotosScreen, PricesScreen, SharedChoicesScreen } from "./screens/MenuTools";
import { MyAccount } from "./screens/MyAccount";
import { MyWorkScreen } from "./screens/MyWork";
import { NotesScreen } from "./screens/Notes";
import { needsALook, OfflineScreen } from "./screens/Offline";
import { OnlinePaymentsScreen, PaymentProviderScreen } from "./screens/OnlinePayments";
import { OrderScreen, OrdersScreen } from "./screens/Orders";
import { OwedScreen } from "./screens/Owed";
import { PhonesScreen } from "./screens/Phones";
import { PickDishes } from "./screens/PickDishes";
import { QrScreen } from "./screens/Qr";
import { QuickScreen } from "./screens/Quick";
import { RecipeScreen, RecipesScreen } from "./screens/Recipes";
import { ReportMailsScreen, ReportsScreen } from "./screens/Reports";
import { RestaurantDetails } from "./screens/RestaurantDetails";
import { Roles } from "./screens/Roles";
import { ConnectionsScreen } from "./screens/Connections";
import { CustomerScreensScreen } from "./screens/CustomerScreens";
import { PrintersScreen } from "./screens/Printers";
import { CustomerScreen, CustomersScreen } from "./screens/Customers";
import { GiftCardsScreen } from "./screens/GiftCards";
import { LettersScreen } from "./screens/Letters";
import { MoneyRulesScreen, PointsRulesScreen, ServiceSettingsScreen } from "./screens/Rules";
import { VouchersScreen } from "./screens/Vouchers";
import { ShiftPlanScreen, StaffTimesScreen } from "./screens/StaffTimes";
import { ExpiringScreen, MovesScreen, NewItemScreen, StockItemScreen, StockScreen, StockSetupScreen } from "./screens/Stock";
import { ChangeEntryScreen, EntryScreen, NewEntryScreen, StockLogScreen } from "./screens/StockLog";
import { StockReportsScreen } from "./screens/StockReports";
import { TableTagsScreen } from "./screens/TableTags";
import { MenuCardScreen } from "./screens/MenuCard";
import { TablesScreen } from "./screens/Tables";
import { TableSetup } from "./screens/TableSetup";
import { TeamScreen } from "./screens/Team";
import { TillScreen, TillsScreen } from "./screens/Till";
import { TodayScreen } from "./screens/Today";
import { WageRunScreen, WagesScreen } from "./screens/Wages";
import { WaitingScreen } from "./screens/Waiting";
import { WantedScreen } from "./screens/Wanted";
import { WebsiteScreen } from "./screens/Website";
import { useScanner } from "./scanner";
import { forgetPack, useKept, usePack } from "./kept";
import { keepMessages } from "./phone";
import { setSession, useMe, useSession, useSessionWatch } from "./session";
import { Button, Loading, PageHead } from "./ui";
import { many, said, t } from "./words";

type Screen = { path: string; name: string; needs: string; element: ReactNode; inside?: Record<string, ReactNode>; wide?: boolean };

/* Any one of the permissions in `needs` opens a screen. The first screen a person has is their home.
   The server checks every call by itself; this list only decides what is shown. */
const SCREENS: { title: string; screens: Screen[] }[] = [
  {
    title: t("Service"),
    screens: [
      { path: "today", name: t("Today"), needs: "see_sales approve_requests take_payments take_orders", element: <TodayScreen /> },
      { path: "billing", name: t("Billing"), needs: "take_payments", element: <BillingScreen />, inside: { ":orderId": <OrderToBill /> } },
      { path: "kitchen", name: t("Kitchen"), needs: "work_kitchen", element: <KitchenScreen />, wide: true },
      { path: "tables", name: t("Tables"), needs: "take_orders watch_service manage_tables", element: <TablesScreen />, inside: { setup: <TableSetup />, plan: <PlanEditor />, waiting: <WaitingScreen /> } },
      {
        path: "orders",
        name: t("Orders"),
        needs: "take_orders watch_service manage_orders",
        element: <OrdersScreen />,
        inside: { ":orderId": <OrderScreen />, ":orderId/add": <PickDishes /> },
      },
      { path: "quick", name: t("Dine-in Ordering"), needs: "take_orders", element: <QuickScreen /> },
      { path: "guest-orders", name: t("Guest orders"), needs: "handle_guest_orders", element: <GuestOrdersScreen /> },
      { path: "bookings", name: t("Bookings"), needs: "manage_bookings take_orders work_kitchen", element: <BookingsScreen /> },
      { path: "kitchen-today", name: t("Kitchen today"), needs: "work_kitchen", element: <KitchenTodayScreen /> },
      { path: "sold-out", name: t("Sold out"), needs: "mark_availability", element: <SoldOutScreen /> },
      { path: "menu-card", name: t("Menu card"), needs: "take_orders take_payments", element: <MenuCardScreen /> },
      { path: "requests", name: t("My requests"), needs: "take_orders take_payments", element: <RequestsScreen /> },
    ],
  },
  {
    title: t("Stock"),
    screens: [
      { path: "stock", name: t("Stock"), needs: "see_stock", element: <StockScreen />, inside: { new: <NewItemScreen />, moves: <MovesScreen />, expiring: <ExpiringScreen />, setup: <StockSetupScreen />, ":itemId": <StockItemScreen /> } },
      { path: "stock-log", name: t("Waste and production"), needs: "see_stock", element: <StockLogScreen />, inside: { "new/:kind": <NewEntryScreen />, ":entryId": <EntryScreen />, ":entryId/change": <ChangeEntryScreen /> } },
      { path: "recipes", name: t("Recipes"), needs: "see_stock", element: <RecipesScreen />, inside: { ":kind/:id": <RecipeScreen /> } },
      { path: "wanted", name: t("Requests for goods"), needs: "record_stock", element: <WantedScreen /> },
      {
        path: "buying",
        name: t("Buying"),
        needs: "manage_stock",
        element: <ShoppingScreen />,
        inside: {
          orders: <PurchasesScreen />,
          "orders/new": <NewPurchaseScreen />,
          "orders/:purchaseId": <PurchaseScreen />,
          deliveries: <DeliveriesScreen />,
          "deliveries/new": <NewDeliveryScreen />,
          "deliveries/:deliveryId": <DeliveryScreen />,
          invoices: <InvoicesScreen />,
          "invoices/new": <NewInvoiceScreen />,
          "invoices/:invoiceId": <InvoiceScreen />,
          offers: <OffersScreen />,
          suppliers: <SuppliersScreen />,
          prices: <PricesCheckScreen />,
        },
      },
      { path: "stock-reports", name: t("Stock reports"), needs: "see_stock", element: <StockReportsScreen /> },
      { path: "kitchen-report", name: t("Kitchen report"), needs: "work_kitchen manage_orders", element: <KitchenReportScreen /> },
    ],
  },
  {
    title: t("Money"),
    screens: [
      { path: "bills", name: t("Bills"), needs: "take_payments see_sales", element: <BillsScreen />, inside: { ":billId": <BillScreen /> } },
      { path: "owed", name: t("Money owed"), needs: "take_payments see_sales", element: <OwedScreen /> },
      { path: "till", name: t("My till"), needs: "take_payments", element: <TillScreen /> },
      { path: "online-payments", name: t("Online payments"), needs: "take_payments see_sales", element: <OnlinePaymentsScreen /> },
      { path: "approvals", name: t("Approvals"), needs: "approve_requests", element: <ApprovalsScreen /> },
      { path: "tills", name: t("Tills"), needs: "approve_requests see_sales", element: <TillsScreen /> },
      { path: "days", name: t("Days"), needs: "approve_requests see_sales", element: <DaysScreen />, inside: { ":day": <DayScreen /> } },
      { path: "reports", name: t("Reports"), needs: "see_sales", element: <ReportsScreen />, inside: { emails: <ReportMailsScreen /> } },
    ],
  },
  {
    title: t("Books"),
    screens: [
      { path: "expenses", name: t("Expenses"), needs: "record_expenses approve_requests see_sales", element: <ExpensesScreen />, inside: { setup: <ExpenseSetupScreen /> } },
      { path: "petty-cash", name: t("Petty cash"), needs: "record_expenses approve_requests see_sales", element: <PettyCashScreen /> },
      { path: "profit", name: t("Profit and loss"), needs: "see_profit", element: <ProfitScreen /> },
      { path: "budgets", name: t("Budgets"), needs: "see_profit", element: <BudgetsScreen /> },
      { path: "bank", name: t("Bank statement"), needs: "see_profit", element: <BankScreen /> },
    ],
  },
  {
    title: t("Staff"),
    screens: [
      { path: "my-work", name: t("My work"), needs: "keep_time", element: <MyWorkScreen /> },
      { path: "shifts", name: t("Shift plan"), needs: "plan_staff", element: <ShiftPlanScreen />, wide: true },
      { path: "staff-times", name: t("Working times"), needs: "plan_staff", element: <StaffTimesScreen /> },
      { path: "wages", name: t("Wages"), needs: "pay_wages", element: <WagesScreen />, inside: { ":runId": <WageRunScreen /> } },
      { path: "team", name: t("Team"), needs: "manage_team", element: <TeamScreen /> },
      { path: "phones", name: t("Phones"), needs: "manage_team", element: <PhonesScreen /> },
    ],
  },
  {
    title: t("Customers"),
    screens: [
      { path: "customers", name: t("Customers"), needs: "see_customers", element: <CustomersScreen />, inside: { ":customerId": <CustomerScreen /> } },
      { path: "gift-cards", name: t("Gift cards"), needs: "take_payments manage_offers", element: <GiftCardsScreen /> },
      { path: "vouchers", name: t("Vouchers"), needs: "manage_offers", element: <VouchersScreen /> },
      { path: "letters", name: t("Messages to customers"), needs: "manage_offers", element: <LettersScreen /> },
      { path: "points", name: t("Points and friends"), needs: "edit_money_rules", element: <PointsRulesScreen /> },
    ],
  },
  {
    title: t("Menu and guests"),
    screens: [
      { path: "menu", name: t("Menu"), needs: "manage_menu", element: <MenuScreen />, inside: { "dish/:dishId": <DishForm />, choices: <SharedChoicesScreen />, kitchen: <CoursesScreen />, prices: <PricesScreen />, photos: <PhotosScreen />, file: <MenuFileScreen /> } },
      { path: "allergens", name: t("Allergens"), needs: "declare_allergens confirm_allergens edit_restaurant", element: <AllergensScreen /> },
      { path: "website", name: t("Website"), needs: "edit_website", element: <WebsiteScreen /> },
      { path: "customer-screens", name: t("Customer screens"), needs: "manage_devices", element: <CustomerScreensScreen /> },
      { path: "kiosk", name: t("Kiosk"), needs: "edit_restaurant", element: <KioskScreen /> },
      { path: "online", name: t("Online ordering"), needs: "edit_restaurant", element: <GuestRulesScreen /> },
      { path: "qr", name: t("QR codes"), needs: "manage_tables edit_website", element: <QrScreen /> },
      { path: "table-tags", name: t("Table tags"), needs: "manage_tables", element: <TableTagsScreen /> },
      { path: "feedback", name: t("Feedback"), needs: "read_feedback", element: <FeedbackScreen /> },
    ],
  },
  {
    title: t("Settings"),
    screens: [
      { path: "printers", name: t("Printers"), needs: "manage_devices work_kitchen take_payments", element: <PrintersScreen /> },
      { path: "buzzers", name: t("Buzzers"), needs: "manage_devices", element: <BuzzersScreen /> },
      { path: "equipment", name: t("Equipment"), needs: "keep_papers", element: <EquipmentScreen /> },
      { path: "documents", name: t("Documents"), needs: "keep_papers", element: <DocumentsScreen />, inside: { ":paperId": <DocumentScreen /> } },
      { path: "service", name: t("Service"), needs: "edit_service_settings", element: <ServiceSettingsScreen /> },
      { path: "money-rules", name: t("Money rules"), needs: "edit_money_rules", element: <MoneyRulesScreen /> },
      { path: "payment-provider", name: t("Payment provider"), needs: "edit_money_rules", element: <PaymentProviderScreen /> },
      { path: "connections", name: t("Connections"), needs: "edit_restaurant", element: <ConnectionsScreen /> },
      { path: "roles", name: t("Roles"), needs: "edit_roles", element: <Roles /> },
      { path: "restaurant", name: t("Restaurant"), needs: "edit_restaurant", element: <RestaurantDetails /> },
      { path: "backups", name: t("Backups"), needs: "edit_restaurant", element: <BackupsScreen /> },
      { path: "emergency", name: t("Emergency access"), needs: "edit_roles", element: <EmergencyScreen /> },
      { path: "audit", name: t("Audit log"), needs: "view_audit_log", element: <AuditLog /> },
    ],
  },
];
/* What fits at the bottom of a phone, most useful first. */
const ON_PHONES = ["today", "billing", "tables", "orders", "kitchen", "kitchen-today", "quick", "bookings", "till", "approvals", "sold-out", "requests", "my-work"];

export function App() {
  const { data: session, error } = useSession();
  const pack = usePack();
  if (!session && error && pack) {
    // Opened without a connection. Who is here is only known again when there is one.
    return (
      <div className="min-h-dvh md:grid md:grid-cols-[13.5rem_minmax(0,1fr)]">
        <p className="truncate border-line bg-panel px-5 py-4 text-lg font-semibold max-md:border-b md:border-r">{pack.restaurant}</p>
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
    const open = ({ data }: MessageEvent) => typeof data?.open === "string" && go(data.open);
    navigator.serviceWorker?.addEventListener("message", open);
    return () => navigator.serviceWorker?.removeEventListener("message", open);
  }, [go]);
  return (
    <Live>
      <Alerts />
      <Rooms restaurant={session.restaurant ?? ""} />
    </Live>
  );
}

function Rooms({ restaurant }: { restaurant: string }) {
  const me = useMe();
  const alerts = useAlerts().filter((alert) => alert.kind !== "decided"); // nothing left to do about those
  const unread = useUnread();
  const groups = SCREENS.map(({ title, screens }) => ({ title, screens: screens.filter((screen) => screen.needs.split(" ").some((code) => me.permissions.includes(code))) }));
  const mine = groups.flatMap((group) => group.screens);
  const [menuOpen, setMenuOpen] = useState(false); // on a phone
  const [folded, setFolded] = useState(() => localStorage.getItem("menu") === "folded"); // beside the screen, on this device
  const fold = (next: boolean) => {
    localStorage.setItem("menu", next ? "folded" : "open");
    setFolded(next);
  };
  const { pathname } = useLocation();
  const [menuPath, setMenuPath] = useState(pathname);
  if (menuPath !== pathname) {
    // Moving to another screen closes the phone menu.
    setMenuPath(pathname);
    setMenuOpen(false);
  }
  useEffect(() => {
    document.title = `${alerts.length ? `(${alerts.length}) ` : ""}${restaurant}`;
  }, [alerts.length, restaurant]);
  useEffect(() => {
    scrollTo(0, 0);
  }, [pathname]);
  // The code on a kitchen ticket or on a number from the kiosk opens its order: at the till to be paid, elsewhere to be worked on.
  const go = useNavigate();
  useScanner((code) => {
    const order = code.match(/\/staff\/orders\/(\d{1,12})$/)?.[1];
    const screen = ["billing", "orders"].find((path) => mine.some((one) => one.path === path));
    if (order && screen) void go(`/${screen}/${order}`);
    return Boolean(order && screen);
  });

  const waiting = (path: string) => alerts.filter((alert) => alert.to.split("/")[1] === path).length;
  const quick = ON_PHONES.map((path) => mine.find((screen) => screen.path === path))
    .filter((screen) => screen !== undefined)
    .slice(0, 4);
  const wide = mine.find((screen) => screen.path === pathname.split("/")[1])?.wide;

  return (
    <div className={`min-h-dvh md:grid ${folded ? "md:grid-cols-[3.5rem_minmax(0,1fr)]" : "md:grid-cols-[13.5rem_minmax(0,1fr)]"} print:block`}>
      {folded && (
        <button type="button" onClick={() => fold(false)} aria-label={t("Show the side menu")} title={t("Show the side menu")} className="sticky top-0 grid h-dvh w-full content-start justify-items-center gap-3 border-r border-line bg-panel py-4 text-2xl text-quiet hover:bg-raised max-md:hidden print:hidden">
          <span aria-hidden="true">»</span>
          <Count n={alerts.length} />
        </button>
      )}
      <div
        id="menu"
        className={`${menuOpen ? "flex" : "hidden"} border-line bg-panel max-md:fixed max-md:inset-0 max-md:bottom-16 max-md:z-10 md:sticky md:top-0 md:flex md:h-dvh md:border-r print:hidden ${folded ? "md:hidden" : ""} flex-col overflow-y-auto px-2 pb-3`}
      >
        <div className="flex shrink-0 items-center justify-between">
          <Link to="/" className="min-w-0 px-3 py-3 text-lg leading-tight font-semibold break-words">
            {restaurant}
          </Link>
          <button type="button" onClick={() => fold(true)} aria-label={t("Hide the side menu")} title={t("Hide the side menu")} className="size-11 shrink-0 rounded-md text-2xl text-quiet hover:bg-raised max-md:hidden">
            <span aria-hidden="true">«</span>
          </button>
        </div>
        <nav aria-label={t("Main")} className="flex-1 divide-y divide-line">
          {groups.map(
            (group) =>
              group.screens.length > 0 && (
                <Group key={group.title} title={group.title} alone={mine.length < 12} here={group.screens.some((screen) => screen.path === pathname.split("/")[1])} waiting={alerts.filter((alert) => group.screens.some((screen) => alert.to.split("/")[1] === screen.path)).length}>
                  {group.screens.map((screen) => (
                    <MenuLink key={screen.path} to={`/${screen.path}`} name={screen.name} waiting={waiting(screen.path)} />
                  ))}
                </Group>
              ),
          )}
        </nav>
        <div className="border-t border-line pt-3">
          <MenuLink to="/notes" name={t("Notes")} waiting={unread} />
          <MenuLink to="/me" name={me.full_name} detail={said(me.role_name)} />
          <SignOut />
        </div>
      </div>
      <main className={`mx-auto w-full p-4 max-md:pb-24 md:p-8 ${wide ? "" : "max-w-6xl"}`}>
        <KeptHere me={me.id} />
        <Catch key={pathname}>
        <Routes>
          <Route index element={<Navigate to={mine[0] ? `/${mine[0].path}` : "/me"} replace />} />
          <Route path="me" element={<MyAccount />} />
          <Route path="notes" element={<NotesScreen />} />
          <Route path="offline" element={<OfflineScreen me={me} />} />
          {mine.map((screen) => (
            <Route key={screen.path} path={screen.path}>
              <Route index element={screen.element} />
              {Object.entries(screen.inside ?? {}).map(([path, element]) => (
                <Route key={path} path={path} element={element} />
              ))}
            </Route>
          ))}
          <Route path="*" element={<NotHere />} />
        </Routes>
        </Catch>
      </main>
      <nav aria-label={t("Quick")} className="fixed inset-x-0 bottom-0 z-10 flex h-16 border-t border-line bg-panel md:hidden print:hidden">
        {quick.map((screen) => (
          <NavLink
            key={screen.path}
            to={`/${screen.path}`}
            className="relative grid flex-1 place-items-center px-1 text-center text-base leading-tight font-medium text-quiet aria-[current=page]:bg-raised aria-[current=page]:text-accent"
          >
            <span>
              {screen.name}
              <Count n={waiting(screen.path)} />
            </span>
          </NavLink>
        ))}
        <button type="button" aria-expanded={menuOpen} aria-controls="menu" onClick={() => setMenuOpen(!menuOpen)} className="flex-1 text-base font-medium text-quiet aria-expanded:text-accent">
          {menuOpen ? t("Close") : t("More")}
        </button>
      </nav>
    </div>
  );
}

/** Something was kept on this device without a connection, and the server refused it or its person must look at it first. */
function KeptHere({ me }: { me: number }) {
  const n = needsALook(useKept(), me);
  const { pathname } = useLocation();
  if (!n || pathname === "/offline") return null;
  return (
    <p role="alert" className="mb-4 rounded-md border border-accent px-4 py-3">
      {many(n, "{n} thing you kept without a connection needs a look.", "{n} things you kept without a connection need a look.")}{" "}
      <Link to="/offline" className="font-medium text-accent underline">
        {t("Look at it")}
      </Link>
    </p>
  );
}

/** People with a few screens see them all. For the others each group opens and closes, and the one they are in is open. */
function Group({ title, alone, here, waiting, children }: { title: string; alone: boolean; here: boolean; waiting: number; children: ReactNode }) {
  const [open, setOpen] = useState(here || title === t("Service"));
  const [wasHere, setWasHere] = useState(here);
  if (here !== wasHere) {
    setWasHere(here);
    if (here) setOpen(true);
  }
  if (alone) return <div className="py-2 first:pt-0">{children}</div>;
  return (
    <div className="py-1 first:pt-0">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-10 w-full items-center justify-between rounded-md px-3 text-left text-base text-quiet hover:bg-raised">
        <span>
          {title}
          {!open && <Count n={waiting} />}
        </span>
        <span aria-hidden="true">{open ? "−" : "+"}</span>
      </button>
      {open && children}
    </div>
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
        <p className="mb-4 text-quiet">{t("Nothing you saved is lost. Load it again, or go on with another screen.")}</p>
        <Button kind="main" onClick={() => location.reload()}>
          {t("Load again")}
        </Button>
      </>
    );
  }
}

function Count({ n }: { n: number }) {
  return (
    n > 0 && (
      <>
        {" "}
        <span className="rounded-full bg-accent px-1.5 text-base font-semibold text-on-accent tabular-nums">{n}</span>
      </>
    )
  );
}

function MenuLink({ to, name, detail, waiting = 0 }: { to: string; name: string; detail?: string; waiting?: number }) {
  return (
    <NavLink
      to={to}
      className="block rounded-md px-3 py-1.5 hover:bg-raised aria-[current=page]:bg-raised aria-[current=page]:text-accent"
    >
      <span className="flex items-center justify-between gap-2 font-medium">
        <span className="truncate">{name}</span>
        <Count n={waiting} />
      </span>
      {detail && <span className="block text-base text-quiet">{detail}</span>}
    </NavLink>
  );
}

function SignOut() {
  const signOut = useMutation({ mutationFn: () => call<Session>("POST", "sign-out"), onSuccess: (session) => (forgetPack(), setSession(session)) });
  return (
    <button
      type="button"
      onClick={() => signOut.mutate()}
      disabled={signOut.isPending}
      className="w-full rounded-md px-3 py-2 text-left font-medium hover:bg-raised"
    >
      {t("Sign out")}
    </button>
  );
}

function NotHere() {
  return (
    <>
      <PageHead title={t("Nothing here")} />
      <p className="mb-4 text-quiet">{t("This page does not exist, or your role does not include it.")}</p>
      <Link to="/" className="text-accent underline">
        {t("Go to your home screen")}
      </Link>
    </>
  );
}

