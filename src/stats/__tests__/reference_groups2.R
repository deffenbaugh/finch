suppressMessages({library(car); library(jsonlite); library(e1071)})
out <- list()
d6 <- function(x) signif(x, 12)

## ---- 1. three-way ANOVA, unbalanced 2x3x2
set.seed(11)
cells <- expand.grid(A = 1:2, B = 1:3, C = 1:2)
ns <- c(3,2,4,3,2,3,3,4,2,3,3,2)
y <- c(); A <- c(); B <- c(); C <- c()
for (i in seq_len(nrow(cells))) {
  v <- round(rnorm(ns[i], 10 + cells$A[i] + 0.5*cells$B[i]*cells$C[i], 2), 1)
  y <- c(y, v); A <- c(A, rep(cells$A[i], ns[i])); B <- c(B, rep(cells$B[i], ns[i])); C <- c(C, rep(cells$C[i], ns[i]))
}
df3 <- data.frame(y, A = factor(A), B = factor(B), C = factor(C))
fit3 <- lm(y ~ A*B*C, data = df3, contrasts = list(A = contr.sum, B = contr.sum, C = contr.sum))
a3 <- Anova(fit3, type = 3)
out$threeWay <- list(y = y, A = A, B = B, C = C,
  ss = d6(a3[2:8, "Sum Sq"]), df = a3[2:8, "Df"], F = d6(a3[2:8, "F value"]), p = d6(a3[2:8, "Pr(>F)"]),
  ssRes = d6(a3["Residuals", "Sum Sq"]), dfRes = a3["Residuals", "Df"], terms = rownames(a3)[2:8])

## ---- 2. one-way RM with sphericity (car on an mlm)
set.seed(5)
n <- 9; k <- 4
Y <- round(matrix(rnorm(n*k, 20, 3), n, k) + rnorm(n, 0, 4) + matrix(c(0, 1, 3, 2), n, k, byrow = TRUE) * (1:n)/5, 2)
mlm <- lm(Y ~ 1)
idata <- data.frame(cond = factor(1:k))
av <- Anova(mlm, idata = idata, idesign = ~cond, type = 3)
s <- summary(av, multivariate = FALSE)
out$rm1 <- list(Y = Y,
  W = d6(s$sphericity.tests[1, 1]), mauchlyP = d6(s$sphericity.tests[1, 2]),
  gg = d6(s$pval.adjustments[1, "GG eps"]), ggP = d6(s$pval.adjustments[1, "Pr(>F[GG])"]),
  hf = d6(s$pval.adjustments[1, "HF eps"]), hfP = d6(s$pval.adjustments[1, "Pr(>F[HF])"]),
  F = d6(s$univariate.tests["cond", "F value"]), p = d6(s$univariate.tests["cond", "Pr(>F)"]))
mt <- mauchly.test(mlm, X = ~1)
out$rm1$mauchlyStat <- d6(unname(mt$statistic)); out$rm1$mauchlyP_stats <- d6(mt$p.value)

## ---- 2b. between x within (mixed) design: HF for the within factor
set.seed(8)
g <- rep(1:3, c(4, 5, 4)); nn <- length(g); kk <- 3
Ym <- round(matrix(rnorm(nn*kk, 50, 5), nn, kk) + rnorm(nn, 0, 6) + outer(g, 1:kk), 2)
mlm2 <- lm(Ym ~ factor(g))
av2 <- Anova(mlm2, idata = data.frame(time = factor(1:kk)), idesign = ~time, type = 3)
s2 <- summary(av2, multivariate = FALSE)
out$mixed <- list(Y = Ym, g = g - 1, W = d6(s2$sphericity.tests["time", 1]), mauchlyP = d6(s2$sphericity.tests["time", 2]),
  gg = d6(s2$pval.adjustments["time", "GG eps"]), hf = d6(s2$pval.adjustments["time", "HF eps"]))

## ---- 3. two-way RM on both factors (subject x A(2) x B(3))
set.seed(21)
ns2 <- 7; a <- 2; b <- 3
arr <- array(0, c(ns2, a, b))
for (s_ in 1:ns2) for (i in 1:a) for (j in 1:b) arr[s_, i, j] <- round(30 + 2*i + j*(i == 2) + s_ * 0.8 + rnorm(1, 0, 1.5 + j*0.4), 2)
long <- expand.grid(subj = 1:ns2, A = 1:a, B = 1:b)
long$y <- arr[cbind(long$subj, long$A, long$B)]
long[] <- lapply(names(long), function(nm) if (nm == "y") long[[nm]] else factor(long[[nm]]))
names(long) <- c("subj", "A", "B", "y")
fit <- summary(aov(y ~ A*B + Error(subj/(A*B)), data = long))
get <- function(stratum, term) { tb <- fit[[stratum]][[1]]; rn <- trimws(rownames(tb)); list(ss = d6(tb[rn == term, "Sum Sq"]), df = tb[rn == term, "Df"], F = d6(tb[rn == term, "F value"]), p = d6(tb[rn == term, "Pr(>F)"]), ssErr = d6(tb[rn == "Residuals", "Sum Sq"])) }
# wide for car: columns in order cell (A=i,B=j) with i outer, j inner (vec index i*b + j)
W <- matrix(NA, ns2, a*b); idx <- 0
for (i in 1:a) for (j in 1:b) { idx <- idx + 1; W[, idx] <- arr[, i, j] }
idata2 <- expand.grid(B = factor(1:b), A = factor(1:a))[, c("A", "B")]
av3 <- Anova(lm(W ~ 1), idata = idata2, idesign = ~A*B, type = 3)
s3 <- summary(av3, multivariate = FALSE)
out$rm2 <- list(data = arr, A = get("Error: subj:A", "A"), B = get("Error: subj:B", "B"), AB = get("Error: subj:A:B", "A:B"),
  ggB = d6(s3$pval.adjustments["B", "GG eps"]), hfB = d6(s3$pval.adjustments["B", "HF eps"]),
  ggAB = d6(s3$pval.adjustments["A:B", "GG eps"]), hfAB = d6(s3$pval.adjustments["A:B", "HF eps"]),
  ggPB = d6(s3$pval.adjustments["B", "Pr(>F[GG])"]), hfPAB = d6(s3$pval.adjustments["A:B", "Pr(>F[HF])"]),
  mauchlyB = d6(s3$sphericity.tests["B", 1]), mauchlyPB = d6(s3$sphericity.tests["B", 2]))

# 3 x 3 design: the interaction has 4 df, so Mauchly's second-order term matters
set.seed(4)
arr3 <- array(round(rnorm(8*3*3, 10, 2), 2), c(8, 3, 3)) + outer(rnorm(8, 0, 2), matrix(1:9, 3, 3))
W3 <- matrix(NA, 8, 9); idx <- 0
for (i in 1:3) for (j in 1:3) { idx <- idx + 1; W3[, idx] <- arr3[, i, j] }
idata3 <- expand.grid(B = factor(1:3), A = factor(1:3))[, c("A", "B")]
s4 <- summary(Anova(lm(W3 ~ 1), idata = idata3, idesign = ~A*B, type = 3), multivariate = FALSE)
out$rm3 <- list(data = arr3, mauchlyAB = d6(s4$sphericity.tests["A:B", 1]), mauchlyPAB = d6(s4$sphericity.tests["A:B", 2]),
  ggAB = d6(s4$pval.adjustments["A:B", "GG eps"]), hfAB = d6(s4$pval.adjustments["A:B", "HF eps"]), FAB = d6(s4$univariate.tests["A:B", "F value"]))

## ---- 4. two-way ANOVA from summaries (raw data analysed with car type 3)
set.seed(3)
nr <- 2; nc <- 3; ncell <- matrix(c(4, 5, 3, 6, 4, 5), nr, nc)
yy <- c(); RR <- c(); CC <- c(); summ <- list()
for (r in 1:nr) for (cc in 1:nc) { v <- round(rnorm(ncell[r, cc], 5 + r + cc*r/2, 1.3), 2); yy <- c(yy, v); RR <- c(RR, rep(r, length(v))); CC <- c(CC, rep(cc, length(v)))
  summ[[length(summ) + 1]] <- list(r = r - 1, c = cc - 1, mean = mean(v), sd = sd(v), n = length(v)) }
f2 <- lm(yy ~ factor(RR)*factor(CC), contrasts = list("factor(RR)" = contr.sum, "factor(CC)" = contr.sum))
a2 <- Anova(f2, type = 3)
out$sum2 <- list(cells = summ, ss = d6(a2[2:4, "Sum Sq"]), F = d6(a2[2:4, "F value"]), p = d6(a2[2:4, "Pr(>F)"]), ssRes = d6(a2["Residuals", "Sum Sq"]))

## ---- 5. Dunnett T3 (studentized maximum modulus by integration), linear trend
grp <- list(c(4.2, 5.1, 3.9, 6.0, 5.5), c(6.8, 7.9, 5.2, 9.1, 8.4, 7.7), c(9.5, 12.1, 8.8, 14.0), c(11.2, 10.4, 12.9, 13.3, 9.9, 15.2, 12.0))
k <- length(grp); m <- k*(k-1)/2
psmm <- function(q, m, nu) integrate(function(s) { ds <- exp((nu/2)*log(nu) - lgamma(nu/2) - (nu/2-1)*log(2) + (nu-1)*log(s) - nu*s^2/2); ds * (2*pnorm(q*s)-1)^m }, 0, Inf, rel.tol = 1e-12)$value
t3 <- list()
for (i in 1:(k-1)) for (j in (i+1):k) {
  x <- grp[[i]]; z <- grp[[j]]; va <- var(x)/length(x); vb <- var(z)/length(z)
  df <- (va+vb)^2/(va^2/(length(x)-1) + vb^2/(length(z)-1)); t <- abs(mean(x)-mean(z))/sqrt(va+vb)
  crit <- uniroot(function(q) psmm(q, m, df) - 0.95, c(1, 20), tol = 1e-12)$root
  t3[[length(t3)+1]] <- list(a = i-1, b = j-1, t = d6(t), df = d6(df), p = d6(1 - psmm(t, m, df)), lo = d6(mean(x)-mean(z) - crit*sqrt(va+vb)))
}
out$t3 <- list(groups = grp, cmp = t3)
# linear trend: contrast c = scores - mean, via lm on the cell-means model
yv <- unlist(grp); gv <- factor(rep(1:k, sapply(grp, length)))
fitg <- lm(yv ~ gv); mse <- deviance(fitg)/df.residual(fitg)
cw <- (1:k) - mean(1:k); mns <- tapply(yv, gv, mean); nsg <- tapply(yv, gv, length)
L <- sum(cw*mns); se <- sqrt(mse*sum(cw^2/nsg))
ssb <- sum(nsg*(mns - mean(yv))^2); sstr <- L^2/sum(cw^2/nsg)
out$trend <- list(L = d6(L), se = d6(se), t = d6(L/se), p = d6(2*pt(-abs(L/se), df.residual(fitg))), slope = d6(L/sum(cw^2)),
  fNon = d6((ssb - sstr)/(k-2)/mse), pNon = d6(pf((ssb - sstr)/(k-2)/mse, k-2, df.residual(fitg), lower.tail = FALSE)))
# with equal n, the trend t^2 equals the F of the linear polynomial contrast in R
## ---- 6. Dunn after Kruskal-Wallis (vs control 0, Holm) and after Friedman (all pairs, Sidak)
kw <- list(c(2.1, 3.4, 1.9, 2.8, 3.0), c(3.9, 4.4, 3.4, 5.1, 4.0, 3.0), c(5.5, 6.1, 4.8, 3.4, 6.6))
yk <- unlist(kw); gk <- rep(1:3, sapply(kw, length)); rk <- rank(yk); N <- length(yk)
mr <- tapply(rk, gk, mean); nk <- tapply(rk, gk, length)
tt <- table(yk); tie <- sum(tt^3 - tt)
base <- N*(N+1)/12 - tie/(12*(N-1))
z <- c((mr[1]-mr[2])/sqrt(base*(1/nk[1]+1/nk[2])), (mr[1]-mr[3])/sqrt(base*(1/nk[1]+1/nk[3])))
praw <- 2*pnorm(-abs(z))
out$dunnKW <- list(groups = kw, z = d6(unname(z)), p = d6(unname(praw)), holm = d6(p.adjust(praw, "holm")))
fr <- matrix(c(7.0, 8.1, 9.3, 6.2, 7.0, 8.8, 5.5, 7.9, 7.1, 8.0, 8.9, 9.9, 6.6, 6.4, 7.7, 7.2, 8.5, 9.0, 6.0, 7.5, 6.9, 5.9, 6.8, 8.2), ncol = 3, byrow = TRUE)
rr <- t(apply(fr, 1, rank)); nf <- nrow(fr); kf <- 3; mrf <- colMeans(rr); sef <- sqrt(kf*(kf+1)/(6*nf))
pairs <- list(c(1,2), c(1,3), c(2,3))
zf <- sapply(pairs, function(p) (mrf[p[1]] - mrf[p[2]])/sef); pf_ <- 2*pnorm(-abs(zf))
out$dunnFr <- list(cols = lapply(1:3, function(j) fr[, j]), z = d6(zf), p = d6(pf_), sidak = d6(1 - (1 - pf_)^3), bonf = d6(pmin(1, 3*pf_)))

## ---- 7. TOST, effect sizes, paired summary t
xa <- c(10.2, 11.5, 9.8, 12.1, 10.9, 11.7, 10.4, 12.6)
xb <- c(11.0, 12.4, 10.1, 13.0, 11.8, 12.2, 11.1, 13.5, 12.0)
lo <- -1.5; hi <- 1.5
d <- mean(xb) - mean(xa); dfp <- length(xa)+length(xb)-2
sp <- sqrt(((length(xa)-1)*var(xa) + (length(xb)-1)*var(xb))/dfp); se <- sp*sqrt(1/length(xa)+1/length(xb))
out$tost <- list(a = xa, b = xb, pLower = d6(pt((d - lo)/se, dfp, lower.tail = FALSE)), pUpper = d6(pt((d - hi)/se, dfp)),
  ciLo = d6(d - qt(0.95, dfp)*se), ciHi = d6(d + qt(0.95, dfp)*se))
vw <- var(xa)/8 + var(xb)/9; dfw <- vw^2/((var(xa)/8)^2/7 + (var(xb)/9)^2/8)
out$tost$welchP <- d6(max(pt((d - lo)/sqrt(vw), dfw, lower.tail = FALSE), pt((d - hi)/sqrt(vw), dfw)))
pa <- c(5.1, 6.0, 4.8, 7.2, 5.9, 6.4, 5.0); pb <- c(5.6, 6.2, 5.5, 7.1, 6.8, 6.9, 5.4)
dd <- pb - pa; sed <- sd(dd)/sqrt(7)
out$tostP <- list(a = pa, b = pb, p = d6(max(pt((mean(dd) + 0.3)/sed, 6, lower.tail = FALSE), pt((mean(dd) - 0.3)/sed, 6))))
# Cohen's d with noncentral-t CI
ncpci <- function(t, df, conf = 0.95) { a <- (1-conf)/2
  c(uniroot(function(ncp) pt(t, df, ncp) - (1-a), c(-50, 50), tol = 1e-13)$root, uniroot(function(ncp) pt(t, df, ncp) - a, c(-50, 50), tol = 1e-13)$root) }
dcoh <- d/sp; sc <- sqrt(8*9/17); ci <- ncpci(dcoh*sc, dfp)/sc
J <- exp(lgamma(dfp/2) - log(sqrt(dfp/2)) - lgamma((dfp-1)/2))
out$cohen <- list(d = d6(dcoh), lo = d6(ci[1]), hi = d6(ci[2]), g = d6(dcoh*J), glo = d6(ci[1]*J))
dz <- mean(dd)/sd(dd); ciz <- ncpci(dz*sqrt(7), 6)/sqrt(7)
out$cohenPaired <- list(dz = d6(dz), lo = d6(ciz[1]), hi = d6(ciz[2]), dav = d6(mean(dd)/((sd(pa)+sd(pb))/2)))
tp <- t.test(pb, pa, paired = TRUE)
out$pairedSummary <- list(md = mean(dd), sdd = sd(dd), n = 7, t = d6(unname(tp$statistic)), p = d6(tp$p.value), lo = d6(tp$conf.int[1]))
# rank-biserial
U_A <- sum(outer(xa, xb, ">")) + 0.5*sum(outer(xa, xb, "=="))
rb <- 1 - 2*U_A/(8*9); serb <- sqrt((8+9+1)/(3*8*9))
out$rbs <- list(r = d6(rb), lo = d6(tanh(atanh(rb) - qnorm(0.975)*serb)))
nz <- dd[dd != 0]; rkz <- rank(abs(nz)); nn_ <- length(nz); maxw <- nn_*(nn_+1)/2
rbp <- (sum(rkz[nz > 0]) - sum(rkz[nz < 0]))/maxw; serp <- sqrt((2*nn_^3 + 3*nn_^2 + nn_)/6)/maxw
out$rbsPaired <- list(r = d6(rbp), hi = d6(tanh(atanh(rbp) + qnorm(0.975)*serp)))
# ANOVA effect sizes (one-way on grp)
an <- anova(fitg); ssb_ <- an[1, 2]; ssw_ <- an[2, 2]; msw <- an[2, 3]
out$eta <- list(eta2 = d6(ssb_/(ssb_+ssw_)), omega2 = d6((ssb_ - (k-1)*msw)/(ssb_+ssw_+msw)))

## ---- 8. column extras
cx <- c(3.1, 4.7, 2.2, 8.9, 5.5, 3.8, 12.4, 4.1, 6.6, 2.9, 5.0, 7.3)
nx <- length(cx); l <- max(which(pbinom(0:(nx-1), nx, 0.5) <= 0.025)) ; # l-1 = this index - 1
lrank <- l  # largest l with pbinom(l-1) <= .025
sx <- sort(cx)
ll <- function(x) { s <- sqrt(mean((x-mean(x))^2)); sum(dnorm(x, mean(x), s, log = TRUE)) }
lln <- function(x) { lx <- log(x); s <- sqrt(mean((lx-mean(lx))^2)); sum(dlnorm(x, mean(lx), s, log = TRUE)) }
out$col <- list(x = cx, skew = d6(e1071::skewness(cx, type = 2)), kurt = d6(e1071::kurtosis(cx, type = 2)),
  hm = d6(1/mean(1/cx)), cv = d6(sd(cx)/mean(cx)), medLo = sx[lrank], medHi = sx[nx + 1 - lrank], lrank = lrank,
  conf = d6(1 - 2*pbinom(lrank - 1, nx, 0.5)), llN = d6(ll(cx)), llLN = d6(lln(cx)), swLog = d6(shapiro.test(log(cx))$p.value))

## ---- 9. p.adjust
pv <- c(0.01, 0.04, 0.03, 0.005, 0.20, 0.0001, 0.049, 0.6)
out$padj <- list(p = pv, holm = p.adjust(pv, "holm"), hochberg = p.adjust(pv, "hochberg"), BH = p.adjust(pv, "BH"), BY = p.adjust(pv, "BY"), bonf = p.adjust(pv, "bonferroni"))

## ---- 10. power
P <- list()
P$t2 <- power.t.test(n = 12, delta = 1.1, sd = 1.4)$power
P$t2n <- power.t.test(delta = 1, sd = 1.5, power = 0.8, tol = 1e-12)$n
P$t2d <- power.t.test(n = 20, sd = 2, power = 0.9, tol = 1e-12)$delta
P$paired1 <- power.t.test(n = 15, delta = 0.6, sd = 1, type = "paired", alternative = "one.sided")$power
P$oneStrict <- power.t.test(n = 6, delta = 0.5, sd = 1, type = "one.sample", strict = TRUE)$power
P$anova <- power.anova.test(groups = 4, n = 5, between.var = 1, within.var = 3)$power
P$anovaN <- uniroot(function(n) power.anova.test(groups = 3, n = n, between.var = 2, within.var = 6)$power - 0.8, c(2, 100), tol = 1e-12)$root
P$prop <- power.prop.test(n = 50, p1 = 0.5, p2 = 0.75)$power
P$propN <- power.prop.test(p1 = 0.3, p2 = 0.5, power = 0.9, tol = 1e-12)$n
P$propP2 <- power.prop.test(n = 80, p1 = 0.2, power = 0.8, tol = 1e-12)$p2
za <- qnorm(0.975); P$corrN <- ((za + qnorm(0.8))/atanh(0.3))^2 + 3; P$corrPow <- pnorm(atanh(0.4)*sqrt(40 - 3) - za)
P$lrEvents <- (za + qnorm(0.8))^2/(0.25*log(0.7)^2); P$lrPow <- pnorm(sqrt(120*0.3*0.7)*abs(log(1.6)) - za)
out$power <- lapply(P, d6)

## ---- 11. KS two-sample
k1 <- c(0.61, 0.29, 0.06, 0.59, -1.73, -0.74, 0.51, -0.56, 0.39, 1.64, 0.05, -0.06, 0.64, -0.82, 0.37, 1.77, 1.09, -1.28, 2.36, 1.31, 1.05, -0.32, -0.4, 1.06)
k2 <- c(2.2, 1.66, 1.38, 0.2, 0.36, 0, 0.96, 1.56, 0.44, 1.5, -0.3, 0.66, 2.31, 3.29, -0.27, -0.37, 0.38, 0.7, 0.52, -0.71)
ka <- ks.test(k1, k2); kg <- ks.test(k1, k2, alternative = "greater"); kl <- ks.test(k1, k2, alternative = "less")
t1 <- c(1, 2, 2, 3, 3, 3, 4, 5, 5, 6); t2 <- c(3, 4, 4, 5, 6, 6, 7, 7, 8, 9, 9)
kt <- ks.test(t1, t2); kta <- suppressWarnings(ks.test(t1, t2, exact = FALSE))
big1 <- round(sin(1:120)*3, 3); big2 <- round(cos(1:100)*3 + 0.5, 3)
kb <- ks.test(big1, big2)
out$ks <- list(k1 = k1, k2 = k2, D = d6(unname(ka$statistic)), p = d6(ka$p.value), Dg = d6(unname(kg$statistic)), pg = d6(kg$p.value), Dl = d6(unname(kl$statistic)), pl = d6(kl$p.value),
  t1 = t1, t2 = t2, Dt = d6(unname(kt$statistic)), pt = d6(kt$p.value), pta = d6(kta$p.value), b1 = big1, b2 = big2, Db = d6(unname(kb$statistic)), pb = d6(kb$p.value))

## ---- 12. noncentral t / F
out$nct <- list(
  a = d6(pt(1.5, 8, 2)), b = d6(pt(-0.7, 3.5, 1.2)), c = d6(pt(10, 25, 6)), d = d6(pt(-2, 12, -4)), e = d6(pt(0.3, 40, 0.5)),
  f1 = d6(pf(2.5, 3, 16, 4.2, lower.tail = FALSE)), f2 = d6(pf(1.2, 5, 40, 25, lower.tail = FALSE)), f3 = d6(pf(4, 2, 10, 0.5, lower.tail = FALSE)))

writeLines(toJSON(out, digits = NA, auto_unbox = TRUE), "/Users/deffenbaugh/Desktop/Finch/src/stats/__tests__/reference_groups2.json")
