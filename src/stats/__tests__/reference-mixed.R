# Reference values for mixedModels.test.ts: Rscript src/stats/__tests__/reference-mixed.R > src/stats/__tests__/reference-mixed.json
suppressPackageStartupMessages({library(lme4); library(lmerTest); library(jsonlite)})
out <- list()
fixtab <- function(m, satt=TRUE) {
  s <- summary(m)$coefficients
  list(names=rownames(s), est=unname(s[,1]), se=unname(s[,2]),
       df=if (satt) unname(s[,"df"]) else NULL, stat=unname(s[,ncol(s)-1]), p=unname(s[,ncol(s)]))
}
vc <- function(m) { v <- as.data.frame(VarCorr(m)); list(grp=v$grp, var1=v$var1, var2=v$var2, vcov=v$vcov, sdcor=v$sdcor) }

# 1. sleepstudy, random intercept and slope
data(sleepstudy, package="lme4")
m1 <- lmer(Reaction ~ Days + (Days|Subject), data=sleepstudy, REML=TRUE)
out$sleep <- list(data=list(y=sleepstudy$Reaction, days=sleepstudy$Days, subject=as.character(sleepstudy$Subject)),
  fixed=fixtab(m1), vc=vc(m1), reml=unname(REMLcrit(m1)))
# 2. same, random intercept only, with a 3-level factor: Days grouped
ss <- sleepstudy; ss$phase <- factor(ifelse(ss$Days < 3, "a", ifelse(ss$Days < 6, "b", "c")))
m2 <- lmer(Reaction ~ phase + (1|Subject), data=ss)
a2 <- anova(m2, type=3)
out$phase <- list(fixed=fixtab(m2), vc=vc(m2), reml=unname(REMLcrit(m2)), F=unname(a2[["F value"]]), dfn=unname(a2$NumDF), dfd=unname(a2$DenDF), p=unname(a2[["Pr(>F)"]]))
# 3. cbpp expanded to 0/1, logistic random intercept
data(cbpp, package="lme4")
rows <- do.call(rbind, lapply(seq_len(nrow(cbpp)), function(i) data.frame(herd=cbpp$herd[i], period=cbpp$period[i], y=c(rep(1, cbpp$incidence[i]), rep(0, cbpp$size[i]-cbpp$incidence[i])))))
m3 <- glmer(y ~ period + (1|herd), data=rows, family=binomial, control=glmerControl(tolPwrss=1e-12))
out$cbpp <- list(data=list(y=rows$y, period=as.character(rows$period), herd=as.character(rows$herd)),
  fixed=fixtab(m3, FALSE), vc=vc(m3), m2ll=as.numeric(-2*logLik(m3)), aic=as.numeric(AIC(m3)))
# 4. grouseticks Poisson random intercept
data(grouseticks, package="lme4")
g <- grouseticks; g$h <- as.numeric(scale(g$HEIGHT))
m4 <- glmer(TICKS ~ YEAR + h + (1|BROOD), data=g, family=poisson, control=glmerControl(tolPwrss=1e-12))
out$grouse <- list(data=list(y=g$TICKS, year=as.character(g$YEAR), h=g$h, brood=as.character(g$BROOD)),
  fixed=fixtab(m4, FALSE), vc=vc(m4), m2ll=as.numeric(-2*logLik(m4)), aic=as.numeric(AIC(m4)))
# 5. Poisson with a random slope (simulated)
set.seed(7)
ns <- 25; nt <- 6
d5 <- expand.grid(t=0:(nt-1), s=1:ns)
b0 <- rnorm(ns, 0, 0.5); b1 <- rnorm(ns, 0, 0.15)
d5$y <- rpois(nrow(d5), exp(1 + 0.1*d5$t + b0[d5$s] + b1[d5$s]*d5$t))
m5 <- glmer(y ~ t + (t|s), data=d5, family=poisson, control=glmerControl(tolPwrss=1e-12))
out$pslope <- list(data=list(y=d5$y, t=d5$t, s=as.character(d5$s)), fixed=fixtab(m5, FALSE), vc=vc(m5), m2ll=as.numeric(-2*logLik(m5)))
cat(toJSON(out, digits=NA, auto_unbox=TRUE))
