import homePage from "../../public/index.html?raw";

/**
 * GET / — the academy's home page (public/index.html), unchanged.
 * Static hosts serve the file directly; this route covers the dev server and
 * any host that hands "/" to the application.
 */
export function loader() {
  return new Response(homePage, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300" },
  });
}
