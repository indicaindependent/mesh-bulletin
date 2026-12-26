// mesh_bulletin partner site. Dec 26 2026: moved to mesh.warheatmap.com, a plain zone with no edge features, so the
// live site equals GitHub. The old warheatmap.app hostname answers with a permanent redirect (no HTML, nothing injected).
export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (u.hostname.endsWith(".warheatmap.app")) {
      u.hostname = u.hostname.replace(/\.warheatmap\.app$/, ".warheatmap.com");
      return Response.redirect(u.toString(), 301);
    }
    return env.ASSETS.fetch(req);
  },
};
