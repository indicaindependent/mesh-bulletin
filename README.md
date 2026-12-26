# Mesh Bulletin

**A reusable peer network that turns a short notice into a radio-sized bulletin.** Any open agentic website can load the `mesh_bulletin` network (after its user approves) and run it in its own browser to get a bulletin under 140 bytes, ready for a MeshCore mesh. It is the second origin for [WarHeatMap Beam](https://github.com/indicaindependent/beam).

> **For judges**
> - Live: https://mesh.warheatmap.com, its own origin, separate from Beam. Exported network: `mesh_bulletin`.
> - Peer lines start with `X1`, carry no warheatmap ID and no Beam trust words, so they can't pass as Beam bulletins.

## Status
Live at https://mesh.warheatmap.com and called by WarHeatMap Beam after the user approves. The official checker runs nightly against the live site.

## Layout
Laid out as the agentify-website skill outputs. `mesh_bulletin.hocon` is the source of truth; the generated files come from `build_network.mjs`. `runtime/` is the pinned agentic-web runtime, unchanged.

## License
Apache-2.0. See [LICENSE](LICENSE), [NOTICE](NOTICE) and [THIRD_PARTY.md](THIRD_PARTY.md).
