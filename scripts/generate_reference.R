# Generates reference values for the StatPlot statistics unit tests.
# Run:  Rscript scripts/generate_reference.R
suppressPackageStartupMessages({ library(jsonlite); library(survival); library(mvtnorm); library(car) })
ref <- list()

# ---------------- distributions
grid_t <- expand.grid(x = c(-3.2, -1.1, 0.4, 2.05, 5.5), df = c(1, 3.5, 10, 47))
ref$dist_t <- lapply(seq_len(nrow(grid_t)), function(i) list(x = grid_t$x[i], df = grid_t$df[i], cdf = pt(grid_t$x[i], grid_t$df[i])))
ref$dist_qt <- lapply(c(0.9, 0.975, 0.995, 0.025), function(p) lapply(c(2, 5, 17.3, 120), function(df) list(p = p, df = df, q = qt(p, df))))
grid_f <- expand.grid(x = c(0.3, 1.7, 4.2, 12), d1 = c(1, 3, 7), d2 = c(4, 20, 95))
ref$dist_f <- lapply(seq_len(nrow(grid_f)), function(i) list(x = grid_f$x[i], d1 = grid_f$d1[i], d2 = grid_f$d2[i], sf = pf(grid_f$x[i], grid_f$d1[i], grid_f$d2[i], lower.tail = FALSE)))
ref$dist_chi2 <- lapply(c(0.5, 3.84, 9.2, 25), function(x) lapply(c(1, 2, 5, 13), function(k) list(x = x, k = k, sf = pchisq(x, k, lower.tail = FALSE))))
ref$dist_norm <- lapply(c(-6, -2.5, -0.3, 0, 1.96, 4), function(z) list(z = z, cdf = pnorm(z)))
grid_tk <- expand.grid(q = c(1.5, 3.1, 4.4, 6.0), k = c(2, 3, 5, 8), df = c(5, 12, 27, 200))
ref$dist_ptukey <- lapply(seq_len(nrow(grid_tk)), function(i) list(q = grid_tk$q[i], k = grid_tk$k[i], df = grid_tk$df[i], cdf = ptukey(grid_tk$q[i], grid_tk$k[i], grid_tk$df[i])))
ref$dist_qtukey <- lapply(c(3, 4, 6), function(k) lapply(c(10, 30), function(df) list(k = k, df = df, q = qtukey(0.95, k, df))))

# ---------------- descriptive
x <- c(12.1, 15.3, 9.8, 22.4, 18.0, 13.7, 16.2, 11.5, 19.9, 14.4, 17.1)
ref$descriptive <- list(x = x, mean = mean(x), sd = sd(x), sem = sd(x)/sqrt(length(x)), median = median(x),
  q1 = unname(quantile(x, 0.25, type = 6)), q3 = unname(quantile(x, 0.75, type = 6)),
  geoMean = exp(mean(log(x))), ciLower = t.test(x)$conf.int[1], ciUpper = t.test(x)$conf.int[2])

# ---------------- t tests (sleep)
a <- sleep$extra[sleep$group == 1]; b <- sleep$extra[sleep$group == 2]
s <- t.test(b, a, var.equal = TRUE); w <- t.test(b, a); p <- t.test(b, a, paired = TRUE)
s1 <- t.test(b, a, var.equal = TRUE, alternative = "greater")
ref$ttest <- list(a = a, b = b,
  student = list(t = unname(s$statistic), df = unname(s$parameter), p = s$p.value, lo = s$conf.int[1], hi = s$conf.int[2]),
  student_greater = list(p = s1$p.value),
  welch = list(t = unname(w$statistic), df = unname(w$parameter), p = w$p.value, lo = w$conf.int[1], hi = w$conf.int[2]),
  paired = list(t = unname(p$statistic), df = unname(p$parameter), p = p$p.value, lo = p$conf.int[1], hi = p$conf.int[2]),
  ftest = list(p = var.test(a, b)$p.value))

# ---------------- nonparametric
ga <- c(1.83, 0.50, 1.62, 2.48, 1.68, 1.88, 1.55, 3.06, 1.30)
gb <- c(0.878, 0.647, 0.598, 2.05, 1.06, 1.29, 1.06, 3.14, 1.29)
mw_exact <- wilcox.test(c(0.80, 0.83, 1.89, 1.04, 1.45, 1.38, 1.91, 1.64, 0.73, 1.46), c(1.15, 0.88, 0.90, 0.74, 1.21), exact = TRUE)
mpg0 <- mtcars$mpg[mtcars$am == 0]; mpg1 <- mtcars$mpg[mtcars$am == 1]
mw_approx <- suppressWarnings(wilcox.test(mpg0, mpg1, exact = FALSE, correct = TRUE))
wx_exact <- wilcox.test(ga, gb, paired = TRUE, exact = TRUE)
wx_approx <- suppressWarnings(wilcox.test(a, b, paired = TRUE, exact = FALSE, correct = TRUE))
kw <- kruskal.test(weight ~ group, data = PlantGrowth)
RoundingTimes <- matrix(c(5.40, 5.50, 5.55, 5.85, 5.70, 5.75, 5.20, 5.60, 5.50, 5.55, 5.50, 5.40, 5.90, 5.85, 5.70,
  5.45, 5.55, 5.60, 5.40, 5.40, 5.35, 5.45, 5.50, 5.35, 5.25, 5.15, 5.00, 5.85, 5.80, 5.70, 5.25, 5.20, 5.10,
  5.65, 5.55, 5.45, 5.60, 5.35, 5.45, 5.05, 5.00, 4.95, 5.50, 5.50, 5.40, 5.45, 5.55, 5.50, 5.55, 5.55, 5.35,
  5.45, 5.50, 5.55, 5.50, 5.45, 5.25, 5.65, 5.60, 5.40, 5.70, 5.65, 5.55, 6.30, 6.30, 6.25), nrow = 22, byrow = TRUE)
fr <- friedman.test(RoundingTimes)
ref$nonparametric <- list(
  mw_exact = list(a = c(0.80, 0.83, 1.89, 1.04, 1.45, 1.38, 1.91, 1.64, 0.73, 1.46), b = c(1.15, 0.88, 0.90, 0.74, 1.21), W = unname(mw_exact$statistic), p = mw_exact$p.value),
  mw_approx = list(a = mpg0, b = mpg1, W = unname(mw_approx$statistic), p = mw_approx$p.value),
  wx_exact = list(a = gb, b = ga, V = unname(wx_exact$statistic), p = wx_exact$p.value),
  wx_approx = list(a = a, b = b, p = wx_approx$p.value),
  kw = list(groups = unname(split(PlantGrowth$weight, PlantGrowth$group)), H = unname(kw$statistic), p = kw$p.value),
  friedman = list(cols = lapply(1:3, function(j) RoundingTimes[, j]), Q = unname(fr$statistic), p = fr$p.value))
# Dunn (tie-corrected, Bonferroni-adjusted), computed from first principles
r <- rank(PlantGrowth$weight); g <- PlantGrowth$group; N <- length(r)
mr <- tapply(r, g, mean); ns <- tapply(r, g, length)
ties <- table(PlantGrowth$weight); tieSum <- sum(ties^3 - ties)
base <- N*(N+1)/12 - tieSum/(12*(N-1))
pr <- combn(3, 2)
ref$nonparametric$dunn <- lapply(1:ncol(pr), function(i) { a <- pr[1,i]; b <- pr[2,i]
  z <- (mr[a]-mr[b])/sqrt(base*(1/ns[a]+1/ns[b])); list(a = a-1, b = b-1, z = unname(z), padj = min(1, 3*2*pnorm(-abs(unname(z))))) })

# ---------------- one-way ANOVA (PlantGrowth)
fit <- aov(weight ~ group, data = PlantGrowth); sm <- summary(fit)[[1]]
tk <- TukeyHSD(fit)$group
groups <- split(PlantGrowth$weight, PlantGrowth$group)
wel <- oneway.test(weight ~ group, data = PlantGrowth, var.equal = FALSE)
bt <- bartlett.test(weight ~ group, data = PlantGrowth)
lv <- leveneTest(weight ~ group, data = PlantGrowth, center = median)
nI <- sapply(groups, length); vI <- sapply(groups, var); mI <- sapply(groups, mean); Ntot <- sum(nI)
ssb <- sum(nI * (mI - mean(PlantGrowth$weight))^2); den <- sum((1 - nI/Ntot) * vI)
bfF <- ssb/den; bfDf <- den^2/sum(((1 - nI/Ntot)*vI)^2/(nI - 1))
mse <- sm$`Mean Sq`[2]; dfw <- sm$Df[2]
# Dunnett vs ctrl via mvtnorm (two-sided)
tv <- sapply(2:3, function(i) (mI[i]-mI[1])/sqrt(mse*(1/nI[i]+1/nI[1])))
lam <- sqrt(nI[2:3]/(nI[2:3]+nI[1])); cr <- outer(lam, lam); diag(cr) <- 1
set.seed(1)
dun <- sapply(tv, function(t) 1 - pmvt(lower = rep(-abs(t), 2), upper = rep(abs(t), 2), df = dfw, corr = cr, algorithm = GenzBretz(maxpts = 2e6, abseps = 1e-7)))
# Sidak (all pairs)
sid <- sapply(1:3, function(i) { a <- pr[1,i]; b <- pr[2,i]; t <- (mI[a]-mI[b])/sqrt(mse*(1/nI[a]+1/nI[b])); pu <- 2*pt(-abs(t), dfw); 1-(1-pu)^3 })
ref$anova1 <- list(groups = unname(groups), f = sm$`F value`[1], p = sm$`Pr(>F)`[1], ssb = sm$`Sum Sq`[1], ssw = sm$`Sum Sq`[2], dfb = sm$Df[1], dfw = dfw,
  tukey = lapply(1:3, function(i) list(diff = unname(tk[i, "diff"]), lwr = unname(tk[i, "lwr"]), upr = unname(tk[i, "upr"]), padj = unname(tk[i, "p adj"]))),
  welch = list(f = unname(wel$statistic), dfd = unname(wel$parameter[2]), p = wel$p.value),
  bf = list(f = bfF, dfd = bfDf, p = pf(bfF, 2, bfDf, lower.tail = FALSE)),
  bartlett = list(chi2 = unname(bt$statistic), p = bt$p.value),
  levene = list(f = lv$`F value`[1], p = lv$`Pr(>F)`[1]),
  dunnett = unname(dun), sidak = unname(sid))

# ---------------- two-way ANOVA (ToothGrowth balanced; warpbreaks unbalanced)
tg <- ToothGrowth; tg$dose <- factor(tg$dose)
m3 <- lm(len ~ dose * supp, data = tg, contrasts = list(dose = contr.sum, supp = contr.sum))
a3 <- Anova(m3, type = 3)
cells <- lapply(levels(tg$dose), function(d) lapply(levels(tg$supp), function(s) tg$len[tg$dose == d & tg$supp == s]))
wb <- warpbreaks[-c(1, 2, 3, 30, 31, 50), ]
m4 <- lm(breaks ~ tension * wool, data = wb, contrasts = list(tension = contr.sum, wool = contr.sum))
a4 <- Anova(m4, type = 3)
cells4 <- lapply(levels(wb$tension), function(d) lapply(levels(wb$wool), function(s) wb$breaks[wb$tension == d & wb$wool == s]))
ref$anova2 <- list(
  balanced = list(cells = cells,
    row = list(ss = a3[2, "Sum Sq"], df = a3[2, "Df"], f = a3[2, "F value"], p = a3[2, "Pr(>F)"]),
    col = list(ss = a3[3, "Sum Sq"], df = a3[3, "Df"], f = a3[3, "F value"], p = a3[3, "Pr(>F)"]),
    int = list(ss = a3[4, "Sum Sq"], df = a3[4, "Df"], f = a3[4, "F value"], p = a3[4, "Pr(>F)"]),
    res = list(ss = a3[5, "Sum Sq"], df = a3[5, "Df"])),
  unbalanced = list(cells = cells4,
    row = list(ss = a4[2, "Sum Sq"], f = a4[2, "F value"], p = a4[2, "Pr(>F)"]),
    col = list(ss = a4[3, "Sum Sq"], f = a4[3, "F value"], p = a4[3, "Pr(>F)"]),
    int = list(ss = a4[4, "Sum Sq"], f = a4[4, "F value"], p = a4[4, "Pr(>F)"]),
    res = list(ss = a4[5, "Sum Sq"], df = a4[5, "Df"])))
# Sidak within rows (ToothGrowth: compare OJ vs VC at each dose, family of 3)
mseB <- a3[5, "Sum Sq"]/a3[5, "Df"]; dfB <- a3[5, "Df"]
ref$anova2$balanced$sidak <- sapply(cells, function(cc) { t <- (mean(cc[[1]]) - mean(cc[[2]]))/sqrt(mseB*(2/10)); pu <- 2*pt(-abs(t), dfB); 1-(1-pu)^3 })

# repeated measures one-way
rm <- RoundingTimes; subj <- factor(rep(1:22, 3)); trt <- factor(rep(1:3, each = 22)); y <- c(rm)
ra <- summary(aov(y ~ trt + Error(subj/trt)))
ref$rmanova <- list(cols = lapply(1:3, function(j) rm[, j]), f = ra$`Error: subj:trt`[[1]]$`F value`[1], p = ra$`Error: subj:trt`[[1]]$`Pr(>F)`[1])

# ---------------- correlation & regression
pc <- cor.test(mtcars$wt, mtcars$mpg); sc <- suppressWarnings(cor.test(mtcars$wt, mtcars$mpg, method = "spearman", exact = FALSE))
lmf <- lm(dist ~ speed, data = cars); ls <- summary(lmf); ci <- confint(lmf)
pb <- predict(lmf, newdata = data.frame(speed = 21), interval = "confidence")
pp <- predict(lmf, newdata = data.frame(speed = 21), interval = "prediction")
ref$correlation <- list(x = mtcars$wt, y = mtcars$mpg,
  pearson = list(r = unname(pc$estimate), t = unname(pc$statistic), p = pc$p.value, lo = pc$conf.int[1], hi = pc$conf.int[2]),
  spearman = list(r = unname(sc$estimate), p = sc$p.value))
ref$linreg <- list(x = cars$speed, y = cars$dist, slope = unname(coef(lmf)[2]), intercept = unname(coef(lmf)[1]),
  seSlope = ls$coefficients[2, 2], seIntercept = ls$coefficients[1, 2], r2 = ls$r.squared, sigma = ls$sigma,
  f = unname(ls$fstatistic[1]), p = pf(ls$fstatistic[1], 1, 48, lower.tail = FALSE)[[1]],
  slopeLo = ci[2, 1], slopeHi = ci[2, 2], band21 = unname(pb[1, 2:3]), pred21 = unname(pp[1, 2:3]))

# ---------------- nonlinear regression
set.seed(42)
lx <- rep(c(-10, -9.5, -9, -8.5, -8, -7.5, -7, -6.5, -6, -5.5, -5), each = 3)
truth <- function(x) 5 + (98 - 5)/(1 + 10^((-7.6 - x) * -1.1))
ly <- round(truth(lx) + rnorm(length(lx), 0, 4), 2)
f4 <- nls(y ~ B + (T - B)/(1 + 10^((L - x) * H)), data = data.frame(x = lx, y = ly), start = list(B = 5, T = 95, L = -7.6, H = -1.1), control = nls.control(tol = 1e-8, maxiter = 500, minFactor = 1e-10))
s4 <- summary(f4); cf <- coef(f4); tq <- qt(0.975, df.residual(f4))
ref$nls4pl <- list(x = lx, y = ly, est = unname(cf), se = unname(s4$coefficients[, 2]),
  lo = unname(cf - tq*s4$coefficients[, 2]), hi = unname(cf + tq*s4$coefficients[, 2]),
  r2 = 1 - sum(resid(f4)^2)/sum((ly - mean(ly))^2), sigma = s4$sigma)
pur <- Puromycin[Puromycin$state == "treated", ]
mm <- nls(rate ~ Vm * conc/(K + conc), data = pur, start = list(Vm = 200, K = 0.1), control = nls.control(tol = 1e-7, minFactor = 1e-10, maxiter = 1000))
smm <- summary(mm)
ref$nlsmm <- list(x = pur$conc, y = pur$rate, est = unname(coef(mm)), se = unname(smm$coefficients[, 2]))
set.seed(7)
tx <- rep(c(0, 1, 2, 4, 6, 8, 12, 16, 24), each = 2)
ty <- round((100 - 10)*exp(-0.25*tx) + 10 + rnorm(length(tx), 0, 2.5), 2)
ed <- nls(y ~ (Y0 - P)*exp(-K*x) + P, data = data.frame(x = tx, y = ty), start = list(Y0 = 90, P = 5, K = 0.2), control = nls.control(tol = 1e-7, minFactor = 1e-10, maxiter = 1000))
sed <- summary(ed)
ref$nlsdecay <- list(x = tx, y = ty, est = unname(coef(ed)), se = unname(sed$coefficients[, 2]))

# ---------------- contingency
f1 <- fisher.test(matrix(c(3, 1, 1, 3), 2, byrow = TRUE)); f2 <- fisher.test(matrix(c(12, 5, 3, 15), 2, byrow = TRUE))
c1 <- chisq.test(matrix(c(12, 5, 3, 15), 2, byrow = TRUE), correct = FALSE); c2 <- chisq.test(matrix(c(12, 5, 3, 15), 2, byrow = TRUE), correct = TRUE)
c3 <- chisq.test(matrix(c(20, 15, 30, 25, 10, 35, 12, 18, 22), 3, byrow = TRUE))
ref$contingency <- list(fisher1 = f1$p.value, fisher2 = f2$p.value, chi2 = list(x = unname(c1$statistic), p = c1$p.value),
  chi2yates = list(x = unname(c2$statistic), p = c2$p.value), chi2rc = list(x = unname(c3$statistic), p = c3$p.value))

# ---------------- survival (aml)
sf <- survfit(Surv(time, status) ~ x, data = aml, conf.type = "log-log")
sd <- survdiff(Surv(time, status) ~ x, data = aml)
g1 <- aml[aml$x == "Maintained", ]; g2 <- aml[aml$x == "Nonmaintained", ]
s1 <- survfit(Surv(time, status) ~ 1, data = g1, conf.type = "log-log")
hr <- (sd$obs[1]/sd$exp[1])/(sd$obs[2]/sd$exp[2])
ref$survival <- list(g1 = list(time = g1$time, event = g1$status), g2 = list(time = g2$time, event = g2$status),
  km1 = list(time = s1$time, surv = s1$surv, lower = s1$lower, upper = s1$upper, std = s1$std.err * s1$surv),
  median1 = unname(summary(s1)$table["median"]),
  chisq = sd$chisq, p = pchisq(sd$chisq, 1, lower.tail = FALSE), obs = sd$obs, exp = sd$exp, hr = hr,
  hrLo = exp(log(hr) - qnorm(0.975)*sqrt(1/sd$exp[1] + 1/sd$exp[2])), hrHi = exp(log(hr) + qnorm(0.975)*sqrt(1/sd$exp[1] + 1/sd$exp[2])))

write(toJSON(ref, auto_unbox = TRUE, digits = NA, pretty = TRUE), "src/stats/__tests__/reference.json")
cat("reference.json written\n")
