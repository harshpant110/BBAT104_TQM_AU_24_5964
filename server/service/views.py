from django.http import Http404, HttpResponse
from django.views.decorators.cache import cache_control

from .models import Photo


@cache_control(public=True, max_age=31536000, immutable=True)
def dish_photo(request, code):
    photo = Photo.objects.filter(pk=code).first()
    if not photo:
        raise Http404
    return HttpResponse(photo.data, content_type="image/webp")
