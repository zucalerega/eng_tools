// How big elements are to be, where: the size asked for, less on faces, edges, and spheres given their own, where the
// surface curves, and where the part's thin, and growing no faster than asked from one place to the next.
#pragma once

#include <numeric>

#include "remesh.h"
#include "surface.h"

namespace {

struct Sphere {
    V3 at;
    double radius, size;
};

/** What's asked of one CAD face. */
struct Wanted {
    double size = 0;       // its elements' size; 0: none of its own
    double level = 0;      // its elements halved this many times
    double edgeSize = 0;   // the size along its edges
    double divisions = 0;  // or how many elements each of its edges is cut into
    double suppress = 0;   // 1: it's to go, and the part closed over it
    double keep = 0;       // 1: something's on it, so it's never taken for too small to matter
    double across = 0;     // a hole's or a pin's diameter; 0: it's neither
};

struct Options {
    double size;       // mm
    double smallest;   // the least that curves and thin places make it
    double perTurn;    // elements to a full turn of a curve; 0: curves don't count
    double growth;     // how much more of a size the next element may be: 0.4 is 1.4 times
    double gap;        // elements across a thin place; 0: thin places don't count
    double defeature;  // faces narrower than this go; 0: none does
    double method;     // 0: swept where it can be, or else tetrahedra; 1: tetrahedra; 2: swept
    double divisions;  // layers of a sweep; 0: as many as the size makes
    double fan;        // a sweep's ends: 0 quadrilaterals, with triangles between; 1 triangles; 2 quadrilaterals alone
    double linear;     // 1: elements with nodes at their corners alone
    double source;     // the face a sweep starts from; -1: whichever suits
};

double near(const std::vector<Sphere>& spheres, double grow, V3 p, double size) {
    for (const Sphere& one : spheres) size = std::min(size, one.size + grow * std::max(0.0, norm(p - one.at) - one.radius));
    return size;
}

/** Which way the inside is thin: a tree of boxes over a surface's triangles, asked how far a ray goes in it. */
struct Tree {
    struct Box {
        V3 lo{1e300, 1e300, 1e300}, hi{-1e300, -1e300, -1e300};
        int from = 0, to = 0, left = -1;  // a leaf's triangles, or where its two halves are
    };
    const Surface& s;
    std::vector<int> order;
    std::vector<Box> boxes;
    explicit Tree(const Surface& of) : s(of), order(of.t.size()) {
        std::iota(order.begin(), order.end(), 0);
        boxes.reserve(order.size());
        boxes.push_back({});
        make(0, 0, int(order.size()));
    }
    V3 middle(int t) const { return (s.p[s.t[t].v[0]] + s.p[s.t[t].v[1]] + s.p[s.t[t].v[2]]) * (1.0 / 3); }
    void make(int at, int from, int to) {
        Box box;
        for (int i = from; i < to; i++)
            for (int v : s.t[order[i]].v) {
                V3 p = s.p[v];
                box.lo = {std::min(box.lo.x, p.x), std::min(box.lo.y, p.y), std::min(box.lo.z, p.z)};
                box.hi = {std::max(box.hi.x, p.x), std::max(box.hi.y, p.y), std::max(box.hi.z, p.z)};
            }
        box.from = from, box.to = to;
        if (to - from > 6) {
            V3 d = box.hi - box.lo;
            auto along = [&](V3 p) { return d.x >= d.y && d.x >= d.z ? p.x : d.y >= d.z ? p.y : p.z; };
            int half = (from + to) / 2;
            std::nth_element(order.begin() + from, order.begin() + half, order.begin() + to,
                             [&](int a, int b) { return along(middle(a)) < along(middle(b)); });
            box.left = int(boxes.size());
            boxes.push_back({});
            boxes.push_back({});
            boxes[at] = box;
            make(box.left, from, half);
            make(box.left + 1, half, to);
            return;
        }
        boxes[at] = box;
    }
    /** How far it is from p along d to the surface's other side, facing back; 1e300 if nothing does. */
    double across(V3 p, V3 d, double least) const {
        double best = 1e300;
        int facing = -1;
        std::vector<int> stack{0};
        while (!stack.empty()) {
            const Box& box = boxes[stack.back()];
            stack.pop_back();
            double in = least, out = best;
            const double from[3] = {p.x, p.y, p.z}, way[3] = {d.x, d.y, d.z}, lo[3] = {box.lo.x, box.lo.y, box.lo.z},
                         hi[3] = {box.hi.x, box.hi.y, box.hi.z};
            bool miss = false;
            for (int k = 0; k < 3; k++) {
                if (std::fabs(way[k]) < 1e-15) {
                    miss = miss || from[k] < lo[k] || from[k] > hi[k];
                    continue;
                }
                double a = (lo[k] - from[k]) / way[k], b = (hi[k] - from[k]) / way[k];
                in = std::max(in, std::min(a, b)), out = std::min(out, std::max(a, b));
            }
            if (miss || in > out * (1 + 1e-9) + 1e-9) continue;
            if (box.left >= 0) {
                stack.push_back(box.left);
                stack.push_back(box.left + 1);
                continue;
            }
            for (int i = box.from; i < box.to; i++) {
                const Tri& t = s.t[order[i]];
                V3 a = s.p[t.v[0]], e = s.p[t.v[1]] - a, f = s.p[t.v[2]] - a, h = cross(d, f);
                double det = dot(e, h);
                if (std::fabs(det) < 1e-300) continue;
                V3 r = p - a, q = cross(r, e);
                double u = dot(r, h) / det, v = dot(d, q) / det, far = dot(f, q) / det;
                if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9 || far < least || far >= best) continue;
                best = far, facing = order[i];
            }
        }
        // The other side of a wall faces the way the ray goes; the side of a corner doesn't, and isn't a thin place.
        return facing >= 0 && dot(unit(s.normal(s.t[facing])), d) > 0.7 ? best : 1e300;
    }
};

/** The size wanted anywhere inside: what the surface wants, growing with the distance from it. */
struct Field {
    struct Box {
        V3 lo, hi;
        double least;
        int from, to, left;
    };
    const Surface& s;
    const std::vector<Sphere>& spheres;
    double grow, most;
    std::vector<int> order;
    std::vector<Box> boxes;
    Field(const Surface& of, const std::vector<Sphere>& in, double growth, double size)
        : s(of), spheres(in), grow(growth), most(size), order(of.p.size()) {
        std::iota(order.begin(), order.end(), 0);
        boxes.push_back({});
        make(0, 0, int(order.size()));
    }
    void make(int at, int from, int to) {
        Box box{{1e300, 1e300, 1e300}, {-1e300, -1e300, -1e300}, 1e300, from, to, -1};
        for (int i = from; i < to; i++) {
            V3 p = s.p[order[i]];
            box.lo = {std::min(box.lo.x, p.x), std::min(box.lo.y, p.y), std::min(box.lo.z, p.z)};
            box.hi = {std::max(box.hi.x, p.x), std::max(box.hi.y, p.y), std::max(box.hi.z, p.z)};
            box.least = std::min(box.least, s.size[order[i]]);
        }
        if (to - from > 8) {
            V3 d = box.hi - box.lo;
            auto along = [&](int i) {
                V3 p = s.p[i];
                return d.x >= d.y && d.x >= d.z ? p.x : d.y >= d.z ? p.y : p.z;
            };
            int half = (from + to) / 2;
            std::nth_element(order.begin() + from, order.begin() + half, order.begin() + to,
                             [&](int a, int b) { return along(a) < along(b); });
            box.left = int(boxes.size());
            boxes.push_back({});
            boxes.push_back({});
            boxes[at] = box;
            make(box.left, from, half);
            make(box.left + 1, half, to);
            return;
        }
        boxes[at] = box;
    }
    double at(V3 p) const {
        double best = near(spheres, grow, p, most);
        int stack[128], n = 0;
        stack[n++] = 0;
        while (n) {
            const Box& box = boxes[stack[--n]];
            V3 off{std::max({box.lo.x - p.x, 0.0, p.x - box.hi.x}), std::max({box.lo.y - p.y, 0.0, p.y - box.hi.y}),
                   std::max({box.lo.z - p.z, 0.0, p.z - box.hi.z})};
            if (box.least + grow * norm(off) >= best) continue;
            if (box.left >= 0 && n < 126) {
                stack[n++] = box.left;
                stack[n++] = box.left + 1;
                continue;
            }
            for (int i = box.from; i < box.to; i++)
                best = std::min(best, s.size[order[i]] + grow * norm(s.p[order[i]] - p));
        }
        return best;
    }
};

/** The edge length its curves want at each vertex; 1e300 where it's flat. */
std::vector<double> curves(const Surface& s, const Options& o, std::vector<char>& curved) {
    std::vector<double> found(s.p.size(), 1e300);
    if (o.perTurn <= 0) return found;
    for (auto& [key, e] : s.edges()) {
        if (e.count != 2 || s.feature(e)) continue;
        const Tri &a = s.t[e.t[0]], &b = s.t[e.t[1]];
        V3 na = s.normal(a), nb = s.normal(b);
        double turn = std::acos(std::clamp(dot(unit(na), unit(nb)), -1.0, 1.0));
        if (turn < 0.01) continue;
        if (a.face == b.face) curved[a.face] = 1;
        int i = int(key >> 32), j = int(key & 0xffffffff);
        double length = norm(s.p[i] - s.p[j]);
        double across = (norm(na) + norm(nb)) / (2 * length);  // the two triangles' mean height over the edge
        double want = std::max(o.smallest, 2 * M_PI * across / turn / o.perTurn);
        found[i] = std::min(found[i], want);
        found[j] = std::min(found[j], want);
    }
    return found;
}

/** The edge length wanted at each vertex. CAD has none in the middle of a flat face or a straight edge, so there'd be
 * nowhere for a size to grow away from a corner: the surface is first cut into pieces of the whole part's size. */
void sizes(Surface& s, const Options& o, const std::vector<Wanted>& faces, const std::vector<Sphere>& spheres) {
    std::vector<char> curved(faces.size(), 0);
    std::vector<double> curve = curves(s, o, curved);
    s.size.assign(s.p.size(), o.size);
    split(s, 12, [&](int i, int j, const Edge& e, V3) {
        bool bent = false;
        for (int k = 0; k < std::min(e.count, 2); k++) bent = bent || curved[s.t[e.t[k]].face];
        curve.push_back(bent ? std::max(curve[i], curve[j]) : 1e300);
        return bent ? 1e300 : o.size;  // a curve's strips are thin already, and once cut has a middle
    });
    s.size.assign(s.p.size(), 1e300);
    for (const Tri& one : s.t)
        for (int v : one.v) s.size[v] = std::min(s.size[v], faces[one.face].size > 0 ? faces[one.face].size : o.size);
    for (size_t i = 0; i < s.p.size(); i++) s.size[i] = std::min(s.size[i], curve[i]);
    auto edges = s.edges();
    // Along edges: those where the same two faces meet are one, and as long as they come to.
    std::unordered_map<Key, double> lengths;
    auto between = [&](const Edge& e) { return edgeKey(s.t[e.t[0]].face, s.t[e.t[1]].face); };
    for (auto& [key, e] : edges)
        if (e.count == 2 && s.t[e.t[0]].face != s.t[e.t[1]].face)
            lengths[between(e)] += norm(s.p[key >> 32] - s.p[key & 0xffffffff]);
    for (auto& [key, e] : edges) {
        if (e.count != 2 || s.t[e.t[0]].face == s.t[e.t[1]].face) continue;
        for (int k = 0; k < 2; k++) {
            const Wanted& on = faces[s.t[e.t[k]].face];
            double want = on.divisions > 0 ? lengths[between(e)] / on.divisions : on.edgeSize;
            if (want <= 0) continue;
            for (int v : {int(key >> 32), int(key & 0xffffffff)}) s.size[v] = std::min(s.size[v], want);
        }
    }
    std::vector<double> level(s.p.size(), 0);
    for (const Tri& one : s.t)
        for (int v : one.v) level[v] = std::max(level[v], faces[one.face].level);
    for (size_t i = 0; i < s.p.size(); i++) s.size[i] = near(spheres, o.growth, s.p[i], s.size[i] * std::pow(0.5, level[i]));
}

/** Smaller where the part's thin, for so many elements across it. */
void thin(Surface& s, const Surface& own, const Options& o) {
    Tree tree(own);
    for (const Tri& one : s.t) {
        V3 in = unit(s.normal(one)) * -1;
        double least = 1e-3 * o.size;
        double wall = tree.across((s.p[one.v[0]] + s.p[one.v[1]] + s.p[one.v[2]]) * (1.0 / 3), in, least);
        if (wall < 1e299)
            for (int v : one.v) s.size[v] = std::min(s.size[v], std::max(o.smallest, wall / o.gap));
    }
}

}  // namespace
