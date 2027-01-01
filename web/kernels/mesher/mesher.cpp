// Yansys's mesher: a part's triangles, in the runs that are its CAD faces (as Caliper reads them), to elements for
// CalculiX, each outside side keeping the face it's on, so loads stay on the faces they were put on.
//
// The faces asked for are taken off first (defeature.h). Then the surface is remeshed, as CAD's triangles are what it
// draws with, long and thin (remesh.h), as fine as sizing.h says. A part with the same section all along is swept
// (sweep.h); any other is filled with tetrahedra by TetGen, which keeps the surface as it is. Where the remeshed surface
// can't be filled (it cuts itself, at a thin gap), TetGen gets the part's own triangles instead, and says so (`fallback`).
//
// Built by build.py into web/src/yansys/kernels; docs/yansys.md, "Meshing", has the why.

#include <cstdio>
#include <map>
#include <set>
#include <string>

#include "defeature.h"
#include "remesh.h"
#include "sizing.h"
#include "surface.h"
#include "sweep.h"
#include "tetgen.h"

namespace {

const Field* wanted = nullptr;  // the sizes TetGen's being held to

/** Whether a tetrahedron's too big for where it is. */
bool tooBig(REAL* a, REAL* b, REAL* c, REAL* d, REAL*, REAL) {
    V3 p{a[0], a[1], a[2]}, q{b[0], b[1], b[2]}, r{c[0], c[1], c[2]}, t{d[0], d[1], d[2]};
    double size = wanted->at((p + q + r + t) * 0.25);
    return std::fabs(dot(cross(q - p, r - p), t - p)) / 6 > size * size * size / 5;
}

/** Fill a surface with second-order tetrahedra: 0, or what TetGen stopped with. */
int fill(const Surface& s, const char* switches, const Field* field) {
    tetgenio in, out;
    wanted = field;
    if (field) in.tetunsuitable = tooBig;
    in.firstnumber = 0;
    in.numberofpoints = int(s.p.size());
    in.pointlist = new REAL[3 * s.p.size()];
    for (size_t i = 0; i < s.p.size(); i++) {
        in.pointlist[3 * i] = s.p[i].x, in.pointlist[3 * i + 1] = s.p[i].y, in.pointlist[3 * i + 2] = s.p[i].z;
    }
    in.numberoffacets = int(s.t.size());
    in.facetlist = new tetgenio::facet[s.t.size()];
    in.facetmarkerlist = new int[s.t.size()];
    for (size_t i = 0; i < s.t.size(); i++) {
        tetgenio::facet& f = in.facetlist[i];
        tetgenio::init(&f);
        f.numberofpolygons = 1;
        f.polygonlist = new tetgenio::polygon[1];
        tetgenio::init(&f.polygonlist[0]);
        f.polygonlist[0].numberofvertices = 3;
        f.polygonlist[0].vertexlist = new int[3]{s.t[i].v[0], s.t[i].v[1], s.t[i].v[2]};
        in.facetmarkerlist[i] = s.t[i].face + 1;
    }
    try {
        tetrahedralize(const_cast<char*>(switches), &in, &out);
    } catch (int code) {
        return code ? code : 1;
    }
    if (out.numberoftetrahedra == 0) return 9;
    result.nodes.assign(out.pointlist, out.pointlist + 3 * out.numberofpoints);
    std::unordered_map<Key, int> mids;
    mids.reserve(size_t(out.numberoftetrahedra) * 2);
    auto mid = [&](int a, int b) {
        auto [at, fresh] = mids.try_emplace(edgeKey(a, b), int(result.nodes.size() / 3));
        if (fresh)
            for (int k = 0; k < 3; k++) result.nodes.push_back((result.nodes[3 * a + k] + result.nodes[3 * b + k]) / 2);
        return at->second;
    };
    std::map<std::array<int, 3>, int> marks;
    auto sorted = [](int a, int b, int c) {
        std::array<int, 3> k{a, b, c};
        std::sort(k.begin(), k.end());
        return k;
    };
    for (int i = 0; i < out.numberoftrifaces; i++) {
        int* f = out.trifacelist + 3 * i;
        if (out.trifacemarkerlist[i] > 0) marks[sorted(f[0], f[1], f[2])] = out.trifacemarkerlist[i] - 1;
    }
    // The corners of a tetrahedron's sides, facing in.
    static const int CORNERS[4][3] = {{0, 1, 2}, {0, 3, 1}, {1, 3, 2}, {2, 3, 0}};
    result.starts.push_back(0);
    for (int i = 0; i < out.numberoftetrahedra; i++) {
        int v[4];
        for (int k = 0; k < 4; k++) v[k] = out.tetrahedronlist[out.numberofcorners * i + k];
        auto at = [&](int n) { return V3{result.nodes[3 * n], result.nodes[3 * n + 1], result.nodes[3 * n + 2]}; };
        if (dot(cross(at(v[1]) - at(v[0]), at(v[2]) - at(v[0])), at(v[3]) - at(v[0])) < 0) std::swap(v[1], v[2]);
        int all[10] = {v[0], v[1], v[2], v[3], mid(v[0], v[1]), mid(v[1], v[2]), mid(v[2], v[0]),
                       mid(v[0], v[3]), mid(v[1], v[3]), mid(v[2], v[3])};
        result.elements.insert(result.elements.end(), all, all + 10);
        result.starts.push_back(int(result.elements.size()));
        for (int k = 0; k < 4; k++) {
            int a = v[CORNERS[k][0]], b = v[CORNERS[k][1]], c = v[CORNERS[k][2]];
            auto mark = marks.find(sorted(a, b, c));
            if (mark == marks.end()) continue;
            // Corners the other way round, so the triangle faces out.
            int one[SIDE] = {mark->second, i, a, c, b, mid(a, c), mid(c, b), mid(b, a), -1, -1};
            result.boundary.insert(result.boundary.end(), one, one + SIDE);
        }
    }
    return 0;
}

/** How much an element is squeezed or stretched where it is most (its Jacobian's least), over what it would be with
 * straight sides: 1 where they are, and 0 or less where it's folded over. */
double least(const int32_t* e) {
    static const int ENDS[6][2] = {{0, 1}, {1, 2}, {2, 0}, {0, 3}, {1, 3}, {2, 3}};
    auto at = [](int n) { return V3{result.nodes[3 * n], result.nodes[3 * n + 1], result.nodes[3 * n + 2]}; };
    V3 p[10];
    for (int k = 0; k < 10; k++) p[k] = at(e[k]);
    double straight = dot(cross(p[1] - p[0], p[2] - p[0]), p[3] - p[0]), found = 1;
    for (int i = 0; i < 14; i++) {  // its corners, its sides' middles, and where CalculiX works it out
        double l[4] = {0, 0, 0, 0};
        if (i < 4) l[i] = 1;
        else if (i < 10) l[ENDS[i - 4][0]] = l[ENDS[i - 4][1]] = 0.5;
        else for (int k = 0; k < 4; k++) l[k] = k == i - 10 ? 0.5854101966249685 : 0.1381966011250105;
        V3 by[4];  // how the place changes with each corner's share
        for (int k = 0; k < 4; k++) by[k] = p[k] * (4 * l[k] - 1);
        for (int k = 0; k < 6; k++) {
            by[ENDS[k][0]] = by[ENDS[k][0]] + p[4 + k] * (4 * l[ENDS[k][1]]);
            by[ENDS[k][1]] = by[ENDS[k][1]] + p[4 + k] * (4 * l[ENDS[k][0]]);
        }
        found = std::min(found, dot(cross(by[1] - by[0], by[2] - by[0]), by[3] - by[0]) / straight);
    }
    return found;
}

/** Put the middles of the outside's sides on the part's own faces, so elements curve as it does. With straight sides, a
 * rod 16 elements around is a 16-sided bar, 5% less stiff in bending than the rod. */
void curve(const Original& original) {
    std::unordered_map<int, std::array<int, 2>> on;  // each middle: the faces it's on, the same one twice for most
    for (size_t i = 0; i < result.boundary.size(); i += SIDE)
        for (int k = 5; k < 8; k++) {
            int face = result.boundary[i];
            auto [at, fresh] = on.try_emplace(result.boundary[i + k], std::array<int, 2>{face, face});
            if (!fresh) at->second[1] = face;
        }
    std::unordered_map<int, V3> was;
    for (auto& [node, faces] : on) {
        double* n = &result.nodes[3 * size_t(node)];
        V3 straight{n[0], n[1], n[2]}, q = straight;
        bool found = true;
        // Between two faces: onto one and then the other, which closes in on the edge where they meet.
        for (int pass = 0; found && pass < (faces[0] == faces[1] ? 1 : 12); pass++) found = original.project(q, faces[pass % 2]);
        if (!found || norm(q - straight) < 1e-9) continue;
        was[node] = straight;
        n[0] = q.x, n[1] = q.y, n[2] = q.z;
    }
    // An element that's bent too far has its sides straight again, and so do its neighbors' there, until none is.
    for (bool again = true; again;) {
        again = false;
        for (size_t e = 0; e < result.elements.size(); e += 10) {
            const int32_t* one = &result.elements[e];
            if (std::none_of(one + 4, one + 10, [&](int n) { return was.count(n); }) || least(one) > 0.3) continue;
            for (int k = 4; k < 10; k++) {
                auto back = was.find(one[k]);
                if (back == was.end()) continue;
                double* n = &result.nodes[3 * size_t(one[k])];
                n[0] = back->second.x, n[1] = back->second.y, n[2] = back->second.z;
                was.erase(back);
                again = true;
            }
        }
    }
}

std::string why(int code) {
    switch (code) {
        case 1: return "it ran out of memory: ask for a coarser mesh";
        case 3: return "its surface cuts through itself";
        case 4: return "it has a feature too small to mesh";
        case 5: return "two of its faces are too close together";
        default: return "TetGen stopped (" + std::to_string(code) + ")";
    }
}

/** Leave the middles of the elements' edges out: first-order elements. */
void cornersOnly() {
    std::vector<int> to(result.nodes.size() / 3, -1);
    std::vector<double> nodes;
    std::vector<int32_t> elements, starts{0}, boundary;
    auto keep = [&](int n) {
        if (to[n] < 0) {
            to[n] = int(nodes.size() / 3);
            for (int k = 0; k < 3; k++) nodes.push_back(result.nodes[3 * size_t(n) + k]);
        }
        return to[n];
    };
    for (size_t e = 0; e + 1 < result.starts.size(); e++) {
        int from = result.starts[e], n = result.starts[e + 1] - from;
        for (int k = 0; k < (n == 10 ? 4 : n == 15 ? 6 : 8); k++) elements.push_back(keep(result.elements[from + k]));
        starts.push_back(int(elements.size()));
    }
    for (size_t i = 0; i < result.boundary.size(); i += SIDE) {
        const int32_t* one = &result.boundary[i];
        int n = one[SIDE - 1] < 0 ? 3 : 4;
        boundary.insert(boundary.end(), one, one + 2);
        for (int k = 0; k < SIDE - 2; k++) boundary.push_back(k < n ? keep(one[2 + k]) : -1);
    }
    result.nodes.swap(nodes);
    result.elements.swap(elements);
    result.starts.swap(starts);
    result.boundary.swap(boundary);
}

std::string listed(const std::vector<int>& faces) {
    std::string said;
    for (size_t i = 0; i < faces.size(); i++)
        said += (i ? (i + 1 < faces.size() ? ", " : " and ") : "") + std::string("face ") + std::to_string(faces[i] + 1);
    return said;
}

int fail(const std::string& message) {
    result.message = message;
    return 1;
}

}  // namespace

extern "C" {

/** Mesh a part: 0 once it's done, or 1, and yy_message says why not. Everything's in mm. `wanted` is of each face, and
 * `options` the whole part's, both doubles in the order of their structs (sizing.h); a sphere is x, y, z, its radius, and
 * the size in it. */
int yy_mesh(const float* positions, int vertices, const uint32_t* triangles, int count, const int32_t* faceOf,
            const double* wantedOf, int faceCount, const double* spheresOf, int sphereCount, const double* optionsOf) {
    result = Result{};
    static_assert(sizeof(Wanted) == 7 * sizeof(double) && sizeof(Options) == 11 * sizeof(double));
    std::vector<Wanted> faces(reinterpret_cast<const Wanted*>(wantedOf), reinterpret_cast<const Wanted*>(wantedOf) + faceCount);
    Options o = *reinterpret_cast<const Options*>(optionsOf);
    std::vector<Sphere> spheres;
    for (int i = 0; i < sphereCount; i++) {
        const double* one = spheresOf + 5 * i;
        spheres.push_back({{one[0], one[1], one[2]}, one[3], one[4]});
    }
    Surface part;
    V3 lo{1e300, 1e300, 1e300}, hi{-1e300, -1e300, -1e300};
    for (int i = 0; i < vertices; i++) {
        V3 a{positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]};
        lo = {std::min(lo.x, a.x), std::min(lo.y, a.y), std::min(lo.z, a.z)};
        hi = {std::max(hi.x, a.x), std::max(hi.y, a.y), std::max(hi.z, a.z)};
        part.p.push_back(a);
    }
    part.size.assign(part.p.size(), o.size);
    for (int i = 0; i < count; i++)
        part.t.push_back({{int(triangles[3 * i]), int(triangles[3 * i + 1]), int(triangles[3 * i + 2])}, faceOf[i]});
    double across = norm(hi - lo);
    weld(part, across * 2e-6);
    int open = 0;
    for (auto& [_, one] : part.edges()) open += one.count != 2;
    if (open)
        return fail("Its surface isn't closed (" + std::to_string(open) +
                    " open edges), so it has no inside to mesh. Export the part from SolidWorks as STEP, and use that.");
    result.became.assign(faceCount, 0);
    auto stuck = defeature(part, faces, o.defeature, across, result.became);
    if (!stuck.empty())
        return fail("The part can't be closed over " + listed(stuck) +
                    ": a hole, a pocket, or a boss needs all its faces picked, and a fillet or a chamfer needs flat "
                    "faces beside it. Otherwise, take it out in CAD.");
    unflatten(part, across * 4e-6);
    std::optional<Way> way;
    if (o.method != 1) way = sweepable(part, across, int(o.source));
    if (o.method == 2 && !way)
        return fail("The part can't be swept" + std::string(o.source >= 0 ? " from that face" : "") +
                    ": its section has to be the same all the way from one flat face to another. Use tetrahedra.");
    for (;;) {
        // A section that ends up as quadrilaterals alone is made twice as coarse first, and each of its cells cut up.
        double times = way && o.fan == 2 ? 2 : 1;
        Options now = o;
        now.size *= times, now.smallest *= times;
        if (times > 1 && o.perTurn > 0) now.perTurn = std::max(8.0, o.perTurn / times);  // any fewer, and curves are corners
        auto asked = faces;
        for (Wanted& one : asked) one.size *= times, one.edgeSize *= times, one.divisions /= times;
        auto round = spheres;
        for (Sphere& one : round) one.size *= times;
        Surface s = part;
        sizes(s, now, asked, round);
        grade(s, now.growth);
        auto sized = [&](int i, int j, const Edge&, V3 at) { return near(round, now.growth, at, halfway(s, i, j, now.growth)); };
        double typical = 0;
        for (double one : s.size) typical += one / double(s.size.size());
        Original original(part, std::max(typical, across / 200));
        for (int turn = 0; turn < 5; turn++) {
            // CAD's triangles are long and thin: flipped as they're split, there are far fewer to collapse again.
            for (int pass = 0; pass < 12 && !split(s, turn ? 12 : 2, sized); pass++) flip(s);
            if (turn < 2 && now.gap > 0) thin(s, part, now);
            if (turn < 2) grade(s, now.growth);
            collapse(s, strays(now.perTurn));
            flip(s);
            smooth(s, original);
        }
        s.compact();
        if (way) {
            if (sweep(s, original, *way, o)) break;
            auto became = result.became;
            result = Result{};
            result.became = became;
            if (o.method == 2) return fail("The part's section can't be swept at this size: use a finer one, or tetrahedra.");
            way.reset();
            continue;
        }
        Field field(s, round, now.growth, now.size);
        char switches[64];
        std::snprintf(switches, sizeof switches, "pYq1.4/12a%.10fQ", now.size * now.size * now.size / 5);
        int code = fill(s, switches, &field);
        if (code) {
            std::snprintf(switches, sizeof switches, "pq1.6/8a%.10fQ", now.size * now.size * now.size / 5);
            if (fill(part, switches, nullptr))
                return fail("The part can't be meshed: " + why(code) + ". Try another size, or a STEP file of it.");
            result.fallback = true;
        }
        curve(original);
        break;
    }
    if (o.linear > 0) cornersOnly();
    return 0;
}

const char* yy_message() { return result.message.c_str(); }
int yy_fallback() { return result.fallback; }
int yy_swept() { return result.swept; }
const int32_t* yy_became() { return result.became.data(); }
const double* yy_nodes() { return result.nodes.data(); }
int yy_node_count() { return int(result.nodes.size() / 3); }
const int32_t* yy_elements() { return result.elements.data(); }
const int32_t* yy_starts() { return result.starts.data(); }
int yy_element_count() { return int(result.starts.size()) - 1; }
const int32_t* yy_boundary() { return result.boundary.data(); }
int yy_boundary_count() { return int(result.boundary.size() / SIDE); }

}
