/** Why these retirement plan settings can't be saved, or null. The app and the external API share these limits. */
export function forecastSettingsProblem(settings: Record<string, any>): string | null {
  if (settings.forecast_age !== undefined) {
    if (typeof settings.forecast_age !== 'number' || settings.forecast_age < 1 || settings.forecast_age > 150) {
      return 'Forecast age must be between 1 and 150';
    }
  }

  if (settings.income_growth_rate !== undefined) {
    if (typeof settings.income_growth_rate !== 'number' || settings.income_growth_rate < 0 || settings.income_growth_rate > 100) {
      return 'Income growth rate must be between 0 and 100';
    }
  }

  if (settings.savings_rate !== undefined) {
    if (typeof settings.savings_rate !== 'number' || settings.savings_rate < 0 || settings.savings_rate > 100) {
      return 'Savings rate must be between 0 and 100';
    }
  }

  if (settings.retirement_savings_rate !== undefined) {
    if (typeof settings.retirement_savings_rate !== 'number' || settings.retirement_savings_rate < 0 || settings.retirement_savings_rate > 100) {
      return 'Retirement savings rate must be between 0 and 100';
    }
  }

  if (settings.retirement_age !== undefined) {
    if (typeof settings.retirement_age !== 'number' || settings.retirement_age < 1 || settings.retirement_age > 100) {
      return 'Retirement age must be between 1 and 100';
    }
  }

  if (settings.social_security_start_age !== undefined) {
    if (typeof settings.social_security_start_age !== 'number' || settings.social_security_start_age < 62 || settings.social_security_start_age > 70) {
      return 'Social Security start age must be between 62 and 70';
    }
  }

  if (settings.social_security_benefit_level !== undefined) {
    if (!['full', 'half', 'none'].includes(settings.social_security_benefit_level)) {
      return 'Social security benefit level must be full, half, or none';
    }
  }

  if (settings.other_retirement_income !== undefined) {
    if (typeof settings.other_retirement_income !== 'number' || settings.other_retirement_income < 0) {
      return 'Other retirement income must be a positive number';
    }
  }

  if (settings.inflation_rate !== undefined) {
    if (typeof settings.inflation_rate !== 'number' || settings.inflation_rate < 0 || settings.inflation_rate > 50) {
      return 'Inflation rate must be between 0 and 50';
    }
  }

  if (settings.distribution_amount !== undefined) {
    if (typeof settings.distribution_amount !== 'number' || settings.distribution_amount < 0) {
      return 'Distribution amount must be a positive number';
    }
  }

  if (settings.distribution_increase_rate !== undefined) {
    if (typeof settings.distribution_increase_rate !== 'number' || settings.distribution_increase_rate < 0 || settings.distribution_increase_rate > 50) {
      return 'Distribution increase rate must be between 0 and 50';
    }
  }

  if (settings.distribution_type !== undefined) {
    if (!['amount', 'percentage'].includes(settings.distribution_type)) {
      return 'Distribution type must be "amount" or "percentage"';
    }
  }

  if (settings.rmd_age !== undefined) {
    if (typeof settings.rmd_age !== 'number' || settings.rmd_age < 70 || settings.rmd_age > 75) {
      return 'RMD age must be between 70 and 75';
    }
  }

  return null;
}
