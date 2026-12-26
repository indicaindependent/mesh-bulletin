// mesh_bulletin partner site. Dec 26 2026: moved to mesh.warheatmap.com, a plain zone with no edge features, so the
// live site equals GitHub. The old warheatmap.app hostname answers with a permanent redirect (308 for non-GET so a POST stays a POST, Max Dec 26) (no HTML, nothing injected).
export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (u.hostname.endsWith(".warheatmap.app")) {
      u.hostname = u.hostname.replace(/\.warheatmap\.app$/, ".warheatmap.com");
      return Response.redirect(u.toString(), (req.method === "GET" || req.method === "HEAD") ? 301 : 308);
    }
    return env.ASSETS.fetch(req);
  },
};
