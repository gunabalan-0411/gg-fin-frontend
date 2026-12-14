import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "react-hot-toast";
import App from "./App";
import "./index.css";
import { installNoNumberStep } from "./utils/noNumberStep";

installNoNumberStep();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
    },
  },
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
      <Toaster
        position="top-right"
        toastOptions={{
          style: {
            background: "hsl(222, 47%, 14%)",
            color: "hsl(213, 31%, 91%)",
            border: "1px solid hsl(216, 34%, 20%)",
          },
        }}
      />
    </QueryClientProvider>
  </React.StrictMode>
);
