// Dependency-free SVG line chart. Time-scaled x axis, so irregular snapshots are honest.
//   PTChart.render(points, { width, height, detailed, fmtV, fmtT })
//   points: [{ t: ms, v: number }] sorted by t. detailed adds axes + hover readout.
globalThis.PTChart = (() => {
  const NS = "http://www.w3.org/2000/svg"
  const s = (tag, attrs, ...kids) => {
    const e = document.createElementNS(NS, tag)
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v)
    e.append(...kids)
    return e
  }

  function render(points, { width, height, detailed, fmtV, fmtT }) {
    if (!points.length)
      throw new Error("chart needs at least one point")
    const m =
      detailed ?
        { l: 54, r: 10, t: 10, b: 20 }
      : { l: 3, r: 3, t: 4, b: 4 }
    const w = width - m.l - m.r
    const h = height - m.t - m.b

    const ts = points.map((p) => p.t)
    const vs = points.map((p) => p.v)
    const t0 = ts[0],
      t1 = ts.at(-1)
    let v0 = Math.min(...vs),
      v1 = Math.max(...vs)
    if (v0 === v1) {
      // flat line: give the scale some room so it sits mid-chart
      const pad = Math.abs(v0) * 0.05 || 1
      v0 -= pad
      v1 += pad
    }
    const x = (t) =>
      m.l + (t1 === t0 ? w / 2 : ((t - t0) / (t1 - t0)) * w)
    const y = (v) => m.t + h - ((v - v0) / (v1 - v0)) * h

    const trend =
      vs.at(-1) < vs[0] ? "down"
      : vs.at(-1) > vs[0] ? "up"
      : "flat"
    const svg = s("svg", {
      viewBox: `0 0 ${width} ${height}`,
      width,
      height,
      class: `chart ${trend}`,
    })
    svg.append(
      s(
        "title",
        {},
        `${fmtV(vs[0])} → ${fmtV(vs.at(-1))} · ${points.length} snapshot${points.length === 1 ? "" : "s"}`,
      ),
    )

    if (detailed) {
      for (const frac of [0, 0.5, 1]) {
        const v = v0 + (v1 - v0) * frac
        svg.append(
          s("line", {
            x1: m.l,
            x2: width - m.r,
            y1: y(v),
            y2: y(v),
            class: "grid",
          }),
          s(
            "text",
            {
              x: m.l - 5,
              y: y(v) + 3,
              class: "axis",
              "text-anchor": "end",
            },
            fmtV(v, true),
          ),
        )
      }
      const sameYear =
        new Date(t0).getFullYear() === new Date(t1).getFullYear()
      svg.append(
        s(
          "text",
          { x: m.l, y: height - 5, class: "axis" },
          fmtT(t0, "axis", sameYear),
        ),
        s(
          "text",
          {
            x: width - m.r,
            y: height - 5,
            class: "axis",
            "text-anchor": "end",
          },
          fmtT(t1, "axis", sameYear),
        ),
      )
    }

    if (points.length > 1) {
      svg.append(
        s("path", {
          d: points
            .map(
              (p, i) =>
                `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`,
            )
            .join(" "),
          class: "line",
        }),
      )
    }
    points.forEach((p, i) => {
      const last = i === points.length - 1
      if (detailed || last || points.length <= 30) {
        svg.append(
          s("circle", {
            cx: x(p.t),
            cy: y(p.v),
            r:
              last ? 2.8
              : detailed ? 2.2
              : 1.6,
            class: last ? "dot last" : "dot",
          }),
        )
      }
    })

    if (detailed) {
      const guide = s("line", {
        y1: m.t,
        y2: m.t + h,
        class: "guide",
      })
      const mark = s("circle", { r: 4, class: "mark" })
      const tipBg = s("rect", { rx: 3, class: "tipbg" })
      const tip = s("text", { y: m.t + 9, class: "tip" })
      const hover = s(
        "g",
        { visibility: "hidden" },
        guide,
        mark,
        tipBg,
        tip,
      )
      svg.append(hover)
      svg.addEventListener("mousemove", (e) => {
        const r = svg.getBoundingClientRect()
        const mx = ((e.clientX - r.left) / r.width) * width
        let best = 0
        for (let i = 1; i < points.length; i++)
          if (Math.abs(x(ts[i]) - mx) < Math.abs(x(ts[best]) - mx))
            best = i
        const px = x(ts[best])
        guide.setAttribute("x1", px)
        guide.setAttribute("x2", px)
        mark.setAttribute("cx", px)
        mark.setAttribute("cy", y(vs[best]))
        tip.textContent = `${fmtT(ts[best], "full")} · ${fmtV(vs[best], false)}`
        const right = px < width / 2
        tip.setAttribute("x", right ? px + 8 : px - 8)
        tip.setAttribute("text-anchor", right ? "start" : "end")
        hover.setAttribute("visibility", "visible")
        const b = tip.getBBox()
        tipBg.setAttribute("x", b.x - 3)
        tipBg.setAttribute("y", b.y - 2)
        tipBg.setAttribute("width", b.width + 6)
        tipBg.setAttribute("height", b.height + 4)
      })
      svg.addEventListener("mouseleave", () =>
        hover.setAttribute("visibility", "hidden"),
      )
    }
    return svg
  }

  return { render }
})()
