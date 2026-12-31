/* What flang calls for complex numbers and rounding, which x86-64 and wasm64 pass differently (numbers.ll has the other
   half: the calls as flang makes them). */
#include <complex.h>
#include <math.h>

void yy_sqrt(double *r, double a, double b) {
    double complex z = csqrt(CMPLX(a, b));
    r[0] = creal(z);
    r[1] = cimag(z);
}
void yy_exp(double *r, double a, double b) {
    double complex z = cexp(CMPLX(a, b));
    r[0] = creal(z);
    r[1] = cimag(z);
}
void yy_div(double *r, double a, double b, double c, double d) {
    double complex z = CMPLX(a, b) / CMPLX(c, d);
    r[0] = creal(z);
    r[1] = cimag(z);
}
double yy_abs(double a, double b) { return cabs(CMPLX(a, b)); }
int yc_lround(double x) { return (int)lround(x); }
int yc_lroundf(float x) { return (int)lroundf(x); }
