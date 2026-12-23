from django import template

from restaurant.words import percent, rupees

register = template.Library()
register.filter("rupees", rupees)
register.filter("percent", percent)
