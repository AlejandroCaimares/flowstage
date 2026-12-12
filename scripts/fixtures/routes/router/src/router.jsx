const router = createBrowserRouter([{ path: "/" }, { path: "orders", children: [{ path: ":id" }] }]);
const jsx = <Route path="profile"><Route path="details" /></Route>;
